
import {RuleError, MAPPattern, createMAPPattern, PatternType, getApgcode, classifyLinear, getKnots, INTSeparator, getHashsoup} from '../core/index.js';


export const DEFAULT_SOUP_COUNT = 64;

const PERIOD_SECURITY = 16;
const MAX_GENERATIONS = 16384;
const MAX_POPULATION = 8192;

const SEPARATOR_GENERATIONS = 128;

const IDENTIFY_LIMIT = 4096;
const MAX_PERIOD_MUL = 64;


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
        if (i % 64 === 0) {
            await Promise.resolve();
        }
        p.runGeneration();
        let pop = p.population;
        await Promise.resolve();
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
        if (type.power !== undefined) {
            return `unknown (power = ${type.power}, population = ${p.population})`;
        } else {
            return `unknown (population = ${p.population})`;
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
        if (i % 4 === 0) {
            await Promise.resolve();
        }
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
        if (apgcode.startsWith('x') || apgcode.startsWith('y')) {
            key = `${key} (id_${apgcode.slice(apgcode.indexOf('_') + 1)})`;
        }
        if (key in objects) {
            objects[key] += 1;
        } else {
            objects[key] = 1;
        }
        if (!(key.includes('spaceship') || key.includes('puffer'))) {
            minX = Math.min(minX, p.xOffset);
            maxX = Math.min(maxX, p.xOffset + p.width);
            minY = Math.min(minY, p.yOffset);
            maxY = Math.min(maxY, p.yOffset + p.height);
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

export async function soupSearch(args: {rule: string, soups?: number}): Promise<string> {
    let base = createMAPPattern(args.rule);
    if (!(base instanceof MAPPattern && base.rule.symmetry === 'D8')) {
        throw new RuleError(`Rule must be an INT rule`);
    }
    let soupCount = args.soups ?? DEFAULT_SOUP_COUNT;
    let knots = getKnots(base.trs);
    let objects: {[key: string]: number} = {};
    let avgFinalPop = 0;
    let avgStabilizeGens = 0;
    let amountExplosive = 0;
    let avgBBNoMovingObjects = 0;
    for (let i = 0; i < soupCount; i++) {
        await Promise.resolve();
        let p = await createRandomSoup(base);
        let stabilizeData = await stabilize(p);
        p = stabilizeData.p;
        let censusData = await censusSoup(stabilizeData, knots);
        for (let [key, value] of Object.entries(censusData.objects)) {
            if (key in objects) {
                objects[key] += value;
            } else {
                objects[key] = value;
            }
        }
        avgFinalPop += p.population;
        let stabilizeGens = p.generation;
        if (stabilizeData.type === 'periodic' || stabilizeData.type === 'linear') {
            stabilizeGens -= stabilizeData.period * PERIOD_SECURITY;
        }
        avgStabilizeGens += stabilizeGens;
        if (stabilizeData.type === 'explosive') {
            amountExplosive += 1;
        }
        avgBBNoMovingObjects += (censusData.bbWidthNoMovingObjects + censusData.bbHeightNoMovingObjects) / 2;
    }
    let objectsSorted = Object.entries(objects).sort((x, y) => y[1] - x[1]);
    let strObjects: string[] = [];
    for (let [key, value] of objectsSorted) {
        strObjects.push(`* ${key}: ${value} occurences`);
    }
    return `
Objects:
${strObjects.join('\n')}
Average final soup population: ${(avgFinalPop / soupCount).toFixed(3)}
Average generations to stabilize: ${(avgStabilizeGens / soupCount).toFixed(3)}
Percent of soups that were explosive: ${(amountExplosive / soupCount * 100).toFixed(3)}%
Average bounding box dimension (width or height) not including moving objects: ${(avgStabilizeGens / soupCount).toFixed(3)}
`.trim() + '\n';
}
