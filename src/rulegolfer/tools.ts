
import {Tool} from 'ollama';

import {RuleError, INT, arrayToTransitions, MAPPattern, createMAPPattern, PatternType, getApgcode, classifyLinear, getKnots, INTSeparator, getHashsoup} from '../core/index.js';


export const DEFAULT_SOUP_COUNT = 64;

const PERIOD_SECURITY = 16;
const MAX_GENERATIONS = 16384;
const MAX_POPULATION = 8192;

const SEPARATOR_GENERATIONS = 128;

const IDENTIFY_LIMIT = 4096;
const MAX_PERIOD_MUL = 64;


export const TOOLS: Tool[] = [];
export const TOOL_HANDLERS: {[key: string]: (args: any) => Promise<string>} = {};


function parseRule(rule: string): MAPPattern {
    let out = createMAPPattern(rule);
    if (!(out instanceof MAPPattern && out.rule.symmetry === 'D8')) {
        throw new RuleError(`Rule must be an INT rule`);
    }
    return out;
}

function getTransitions(rule: string): string[] {
    let trs = parseRule(rule).trs;
    let data = arrayToTransitions(trs, INT);
    if (data === false) {
        throw new Error('arrayToTransitions failed');
    }
    return data[0].map(x => 'B' + x).concat(data[1].map(x => 'S' + x));
}


TOOLS.push({
    type: 'function',
    function: {
        name: 'get_rule_info',
        description: `Checks an INT rule to make sure it can support spaceships and doesn't contain any likely-explosive conditions, and gets information about its transitions. Completes instantly, no penalty or latency, use this as often as you want. Also gets the transitions of that rule, so can be used for general utility as well as checking. IMPORTANT: ALWAYS CALL THIS TOOL AND EXAMINE ITS OUTPUT BEFORE RUNNING THE \`soup_search\` TOOL.`,
        parameters: {
            type: 'object',
            required: ['rule'],
            properties: {
                rule: {
                    type: 'string',
                    description: `INT rule`,
                },
            },
        },
    },
});

TOOL_HANDLERS['get_rule_info'] = async (args: {rule: string}): Promise<string> => {
    let p = parseRule(args.rule);
    let B1c = Boolean(p.trs[0b000_000_001]);
    let B1e = Boolean(p.trs[0b000_000_010]);
    let B2a = Boolean(p.trs[0b000_000_011]);
    let B2c = Boolean(p.trs[0b000_000_101]);
    let B2e = Boolean(p.trs[0b000_001_010]);
    let B3a = Boolean(p.trs[0b000_001_011]);
    let B3i = Boolean(p.trs[0b000_000_111]);
    let lines: string[] = [];
    if (B1c) {
        lines.push('Rule contains B1c');
    } else if (B1e) {
        lines.push('Rule contains B1e');
    } else if (B2a) {
        lines.push('Rule contains B2a');
    } else if ((B2c || B3i) && (B2e || B3a)) {
        lines.push('Rule can have spaceships');
    } else {
        lines.push('Rule cannot have spaceships');
    }
    let trs = getTransitions(args.rule);
    let bTrsCount = trs.filter(x => x.startsWith('B')).length;
    let sTrsCount = trs.filter(x => x.startsWith('S')).length;
    lines.push(`${trs.length} total transitions (${bTrsCount} birth transitions, ${sTrsCount} survival transitions)`);
    lines.push(`Transitions: ${trs.join(', ')}`);
    return lines.join('\n');
}


let randomSoupCount = 0;
async function createRandomSoup(base: MAPPattern): Promise<MAPPattern> {
    let {height, width, data} = await getHashsoup(`k_${randomSoupCount}_${Date.now()}_${Math.floor(Math.random() * 1000000)}`, 'C1');
    randomSoupCount++;
    let p = base.copy();
    p.setData(height, width, data);
    return p;
}

type StabilizeResult = ({p: MAPPattern}) & (
    | {type: 'periodic', period: number}
    | {type: 'linear', period: number}
    | {type: 'explosive'}
);

async function stabilize(p: MAPPattern): Promise<StabilizeResult> {
    p.run(60);
    let maxPeriod = 6;
    let pops: number[] = [];
    for (let i = 0; i < MAX_GENERATIONS; i++) {
        p.runGeneration();
        let pop = p.population;
        if (pop > MAX_POPULATION) {
            return {p, type: 'explosive'};
        }
        if (pop === 0) {
            return {p, type: 'periodic', period: 1};
        }
        for (let period = 1; period < Math.min(maxPeriod, Math.floor(i / PERIOD_SECURITY)); period++) {
            let found = true;
            for (let j = 1; j < 16; j++) {
                if (pop !== pops[pops.length - period * j]) {
                    found = false;
                    break;
                }
            }
            if (found) {
                return {p, type: 'periodic', period};
            }
        }
        for (let period = 1; period < Math.floor(i / PERIOD_SECURITY); period++) {
            let diff = pop - pops[pops.length - period];
            let found = true;
            for (let j = 1; j < 16; j++) {
                if (diff !== pops[pops.length - period * j] - pops[pops.length - period * (j + 1)]) {
                    found = false;
                    break;
                }
            }
            if (found) {
                return {p, type: 'linear', period};
            }
        }
        pops.push(pop);
        if (i === 60) {
            maxPeriod = 12;
        } else if (i === 120) {
            maxPeriod = 24;
        } else if (i === 240) {
            maxPeriod = 60;
        } else if (i > 1024) {
            maxPeriod = i / (PERIOD_SECURITY / 2);
        }
    }
    return {p, type: 'explosive'};
}

function identifyPeriodic2(p: MAPPattern): PatternType {
    p = p.copy().shrinkToFit();
    let phases: MAPPattern[] = [p.copy()];
    let pops: number[] = [p.population];
    let hashes: number[] = [p.hash32()];
    for (let i = 0; i < IDENTIFY_LIMIT; i++) {
        p.runGeneration();
        p.shrinkToFit();
        let pop = p.population;
        if (pop > MAX_POPULATION) {
            return {stabilizedAt: -1, period: -1, pops, hashes, phases};
        }
        let hash = p.hash32();
        if (pop === 0) {
            for (let j = 0; j < p.rule.period; j++) {
                phases.push(p.copy());
            }
            return {period: p.rule.period, stabilizedAt: i, disp: [0, 0], pops: [0], hashes: [hash], phases};
        }
        if ((i + 1) % p.rule.period === 0) {
            for (let j = 0; j <= i; j += p.rule.period) {
                if (hash === hashes[j] && pop === pops[j]) {
                    let q = phases[j];
                    let disp = p.isEqualWithTranslate(q);
                    if (disp) {
                        return {
                            period: i - j + 1,
                            stabilizedAt: j,
                            disp,
                            pops,
                            hashes,
                            phases,
                        };
                    }
                }
                for (let period = 1; period < Math.floor((i - j) / 16); period++) {
                    let diff = pop - pops[pops.length - period];
                    if (diff === 0) {
                        continue;
                    }
                    let found = true;
                    for (let k = 1; k < 16; k++) {
                        if (diff !== pops[pops.length - period * k] - pops[pops.length - period * (k + 1)]) {
                            found = false;
                            break;
                        }
                    }
                    if (found) {
                        return {linear: true, period, stabilizedAt: j, pops, hashes, phases};
                    }
                }
            }
        }
        phases.push(p.copy());
        pops.push(pop);
        hashes.push(hash);
    }
    return {stabilizedAt: -1, period: -1, pops, hashes, phases};
}

function getDescription(p: MAPPattern, type: PatternType): string {
    let period = type.period;
    if (type.linear) {
        classifyLinear(p, type, MAX_PERIOD_MUL);
        if (type.disp !== undefined) {
            if (!(type.disp[0] === 0 && type.disp[1] === 0)) {
                return `period-${period} puffer`;
            } else {
                return `period-${period} gun`;
            }
        } else {
            return `period-${period} linear growth`;
        }
    } else if (type.disp !== undefined) {
        let [dx, dy] = type.disp;
        if (dx === 0 && dy === 0) {
            if (period === 1) {
                return `${p.population}-cell still life`;
            } else {
                return `period-${period} oscillator`;
            }
        } else {
            dx = Math.abs(dx);
            dy = Math.abs(dy);
            if (dy > dx) {
                let temp = dx;
                dx = dy;
                dy = temp;
            }
            if (dy === 0) {
                return `${dx}c/${period}o orthogonal spaceship`;
            } else if (dx === dy) {
                return `${dx}c/${period}d diagonal spaceship`;
            } else {
                return `(${dx}, ${dy})c/${period} oblique spaceship`;
            }
        }
    } else {
        // add in the power value if possible
        getApgcode(type);
        if (type.power !== undefined && !Number.isNaN(type.power)) {
            return `unknown (power = ${type.power})`;
        } else {
            return `unknown`;
        }
    }
}

interface SoupData {
    objects: {[key: string]: number};
    bbWidthNoMovingObjects: number;
    bbHeightNoMovingObjects: number;
}

async function censusSoup(data: StabilizeResult, knots: Uint8Array): Promise<SoupData> {
    let p = data.p;
    let sep = new INTSeparator(p, knots);
    sep.generation = p.generation;
    let objs: [MAPPattern, PatternType][] = [];
    let found = false;
    for (let i = 0; i < SEPARATOR_GENERATIONS; i++) {
        let reassigned = sep.runGeneration();
        let reassigned2 = sep.resolveKnots();
        if (reassigned || reassigned2) {
            continue;
        }
        objs = sep.getObjects().map(x => [x, identifyPeriodic2(x)]);
        if (objs.every(([_, x]) => x.stabilizedAt === 0 && x.pops[x.pops.length - 1] !== 0)) {
            found = true;
            break;
        }
    }
    if (!found) {
        objs = sep.getObjects().map(x => [x, identifyPeriodic2(x)]);
    }
    let objects: {[key: string]: number} = {};
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let [p, type] of objs) {
        if (p.isEmpty()) {
            continue;
        }
        let apgcode = getApgcode(type);
        let key = getDescription(p, type);
        if (key.includes('oscillator') || key.includes('spaceship')) {
            key = `${key} (id_${apgcode.slice(apgcode.indexOf('_') + 1)})`;
        }
        if (key in objects) {
            objects[key] += 1;
        } else {
            objects[key] = 1;
        }
        if (!(key.includes('spaceship') || key.includes('puffer'))) {
            minX = Math.min(minX, p.xOffset);
            maxX = Math.max(maxX, p.xOffset + p.width);
            minY = Math.min(minY, p.yOffset);
            maxY = Math.max(maxY, p.yOffset + p.height);
        }
    }
    let bbWidthNoMovingObjects = maxX - minX;
    if (bbWidthNoMovingObjects === -Infinity) {
        bbWidthNoMovingObjects = 0;
    }
    let bbHeightNoMovingObjects = maxY - minY;
    if (bbHeightNoMovingObjects === -Infinity) {
        bbHeightNoMovingObjects = 0;
    }
    return {
        objects,
        bbWidthNoMovingObjects,
        bbHeightNoMovingObjects,
    };
}

TOOLS.push({
    type: 'function',
    function: {
        name: 'soup_search',
        description: `Check an INT rule for its properties and common objects by running random patterns (aka soups) until they stabilize (specifically, 16x16 random patterns are run). Returns an object frequency list and information about how chaotic the rule is. Soups can occasionally be misclassified as explosive. Can take up to a minute of time to complete, but can also complete instantly.`,
        parameters: {
            type: 'object',
            required: ['rule'],
            properties: {
                rule: {
                    type: 'string',
                    description: `INT rule`,
                },
                soups: {
                    type: 'number',
                    description: `Number of soups to run (default ${DEFAULT_SOUP_COUNT})`,
                },
            },
        },
    },
});

TOOL_HANDLERS['soup_search'] = async (args: {rule: string, soups?: number}): Promise<string> => {
    let start = performance.now();
    let base = parseRule(args.rule);
    let soupCount = args.soups ?? DEFAULT_SOUP_COUNT;
    let knots = getKnots(base.trs);
    let objects: {[key: string]: number} = {};
    let totalObjectsPerSoup = 0;
    let totalFinalPop = 0;
    let totalStabilizeGens = 0;
    let totalAmountExplosive = 0;
    let totalBBNoMovingObjects = 0;
    for (let i = 0; i < soupCount; i++) {
        await Promise.resolve();
        let p = await createRandomSoup(base);
        let stabilizeData = await stabilize(p);
        p = stabilizeData.p;
        let censusData = await censusSoup(stabilizeData, knots);
        let objectList = Object.entries(censusData.objects);
        totalObjectsPerSoup += objectList.length;
        for (let [key, value] of objectList) {
            if (key in objects) {
                objects[key] += value;
            } else {
                objects[key] = value;
            }
        }
        totalFinalPop += p.population;
        let stabilizeGens = p.generation;
        if (stabilizeData.type === 'periodic' || stabilizeData.type === 'linear') {
            stabilizeGens -= stabilizeData.period * PERIOD_SECURITY;
        }
        totalStabilizeGens += stabilizeGens;
        if (stabilizeData.type === 'explosive') {
            totalAmountExplosive += 1;
        }
        totalBBNoMovingObjects += (censusData.bbWidthNoMovingObjects + censusData.bbHeightNoMovingObjects) / 2;
    }
    let objectsSorted = Object.entries(objects).sort((x, y) => y[1] - x[1]);
    let strObjects: string[];
    if (objectsSorted.length === 0) {
        strObjects = ['No objects found'];
    } else {
        strObjects = ['Objects:'];
        for (let [key, value] of objectsSorted) {
            strObjects.push(`* ${key}: ${value} occurences`);
        }
    }
    let end = performance.now();
    return `
Time: ${((end - start) / 1000).toFixed(3)} seconds
${strObjects.join('\n')}
Average objects per soup: ${(totalObjectsPerSoup / soupCount).toFixed(3)}
Average final soup population: ${(totalFinalPop / soupCount).toFixed(3)}
Average generations to stabilize: ${(totalStabilizeGens / soupCount).toFixed(3)}
Percent of soups that were explosive: ${(totalAmountExplosive / soupCount * 100).toFixed(3)}%
Average final bounding box dimension (width or height) not including moving objects: ${(totalBBNoMovingObjects / soupCount).toFixed(3)}
`.trim();
}
