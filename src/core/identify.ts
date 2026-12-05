
/* Contains utilities for identifying and getting other information about patterns. */

import {LifewebError, stringMD5} from './util.js';
import {Pattern} from './pattern.js';
import {MinmaxError, PhaseData, Minmax, findMinmax} from './minmax.js';


/** The output of `identifyPeriodic`, contains basic information about a possibly periodic pattern. */
export interface PatternType extends PhaseData {
    /** If the pattern wasn't stable when identified, this will be set to the generation where the periodicity started. */
    stabilizedAt: number;
    /** The period, is -1 if no periodicity is detected. */
    period: number;
    /** The (x, y) displacement. */
    disp?: [number, number];
    /** Whether it is linear growth. In this case, unless `classifyLinear` has been called and succeeded (set the `disp` property), the period is the population period. */
    linear?: boolean;
    /** The power of it, set by `getApgcode` but nowhere else. Also, `getApgcode`'s implementation may be broken. */
    power?: number;
}


/** Performs basic identification of a pattern.
 * @param limit The maximum number of generations to run for.
 * @param acceptStabilized Whether to check for unstable patterns that stabilize into other patterns.
 */
export function identifyPeriodic(p: Pattern, limit: number, acceptStabilized: boolean = true, checkLinear: boolean = true): PatternType {
    p = p.copy().shrinkToFit();
    let phases: Pattern[] = [p.copy()];
    let pops: number[] = [p.population];
    let hashes: number[] = [p.hash32()];
    for (let i = 0; i < limit; i++) {
        p.runGeneration();
        p.shrinkToFit();
        let pop = p.population;
        let hash = p.hash32();
        if (pop === 0) {
            for (let j = 0; j < p.rule.period; j++) {
                phases.push(p.copy());
            }
            return {period: p.rule.period, stabilizedAt: i, disp: [0, 0], pops: [0], hashes: [hash], phases};
        }
        if ((i + 1) % p.rule.period === 0) {
            for (let j = 0; j <= (acceptStabilized ? i : 0); j += p.rule.period) {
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
                if (checkLinear) {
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
        }
        phases.push(p.copy());
        pops.push(pop);
        hashes.push(hash);
    }
    return {stabilizedAt: -1, period: -1, pops, hashes, phases};
}


/** Gets the apgcode of a pattern. */
export function getApgcode(type: PatternType): string {
    if (type.linear) {
        let diffs = type.pops.slice(type.stabilizedAt, -type.period).map((x, i) => type.pops[type.stabilizedAt + i + type.period] - x);
        let subperiod: number | null = null;
        for (let i = 1; i < type.period; i++) {
            let found = true;
            for (let j = 0; j < diffs.length - i - 1; j++) {
                if (diffs[j] !== diffs[j + i]) {
                    found = false;
                    break;
                }
            }
            if (found) {
                subperiod = i;
                break;
            }
        }
        if (subperiod === null) {
            return 'PATHOLOGICAL';
        } else {
            let moment0 = 0;
            let moment1 = 0;
            let moment2 = 0;
            for (let i = 0; i < type.period; i++) {
                let diff = type.pops[i + subperiod] - type.pops[i];
                moment0 += diff;
                moment1 += diff**2;
                moment2 += diff**3;
            }
            let str = moment1 + '#' + moment2;
            let array = new Uint8Array(str.length);
            for (let i = 0; i < str.length; i++) {
                array[i] = str.charCodeAt(i);
            }
            return `yl${type.period}_${subperiod}_${moment0}_${stringMD5(moment1 + '#' + moment2)}`;
        }
    } else if (type.disp) {
        let prefix: string;
        if (type.disp[0] === 0 && type.disp[1] === 0) {
            let cells = type.pops[type.pops.length - 1];
            if (type.period === 1) {
                if (cells === 0) {
                    return 'xs0_0';
                }
                prefix = 'xs' + cells;
            } else {
                if (cells === 0) {
                    return `xp${type.period}_0`;
                }
                prefix = 'xp' + type.period;
            }
        } else {
            prefix = 'xq' + type.period;
        }
        return type.phases[type.stabilizedAt].shrinkToFit().toCanonicalApgcode(type.period, prefix);
    } else {
        let n = 0;
        let sumLogX = 0;
        let sumLogX2 = 0;
        let sumLogY = 0;
        let sumLogXLogY = 0;
        for (let i = 0; i < type.pops.length; i++) {
            let val = type.pops[i];
            if (!Number.isFinite(val) || val <= 0) {
                continue;
            }
            let x = Math.log(i + 1);
            let y = Math.log(val);
            n++;
            sumLogX += x;
            sumLogX2 += x * x;
            sumLogY += y;
            sumLogXLogY += x * y;
        }
        let denominator = n * sumLogX2 - sumLogX * sumLogX;
        let power: number;
        if (n < 2 || denominator === 0) {
            power = 0;
        } else {
            power = (n * sumLogXLogY - sumLogX * sumLogY) / denominator;
        }
        type.power = power;
        if (power < 1.15) {
            return 'PATHOLOGICAL';
        } else if (power < 1.65) {
            return 'zz_REPLICATOR';
        } else if (power < 2.1) {
            return 'zz_LINEAR';
        } else if (power < 2.9) {
            return 'zz_EXPLOSIVE';
        } else {
            return 'zz_QUADRATIC';
        }
    }
}


/** Parses a 5S-style speed format. */
export function parseSpeed(speed: string): {dx: number, dy: number, period: number} {
    speed = speed.toLowerCase();
    let disp: string;
    let period: string;
    if (speed.includes('c')) {
        [disp, period] = speed.split('c');
        if (period.startsWith('/')) {
            period = period.slice(1);
        }
        if (disp === '' || disp === '-') {
            disp += '1';
        }
    } else if (speed.includes('/')) {
        [disp, period] = speed.split('/');
    } else if (speed.startsWith('p')) {
        return {dx: 0, dy: 0, period: Number(speed.slice(1))};
    } else {
        throw new LifewebError(`Invalid speed: '${speed}' (no 'c', '/', or 'p' detected)`);
    }
    let p = Number(period.endsWith('o') || period.endsWith('d') ? period.slice(0, -1) : period);
    let x: number;
    let y: number;
    let num = Number(disp);
    if (!Number.isNaN(num) && disp !== '') {
        x = num;
        if (period.endsWith('d')) {
            y = num;
        } else {
            y = 0;
        }
    } else if (disp.startsWith('(')) {
        let parts = disp.slice(1, -1).split(',');
        x = Number(parts[0]);
        y = Number(parts[1]);
        if (Number.isNaN(x) || Number.isNaN(y) || parts.length !== 2) {
            throw new LifewebError(`Invalid speed: '${speed}' (invalid parenthesized displacement)`);
        }
    } else if (disp === '') {
        x = 1;
        if (period.endsWith('d')) {
            y = 1;
        } else {
            y = 0;
        }
    } else {
        throw new LifewebError(`Invalid speed: '${speed}' (invalid displacement)`);
    }
    return {dx: x, dy: y, period: p};
}

/** The reverse of `parseSpeed`, unparses into a normalized 5S-style format. */
export function speedToString(dx: number, dy: number, period: number): string {
    dx = Math.abs(dx);
    dy = Math.abs(dy);
    if (dy > dx) {
        let temp = dx;
        dx = dy;
        dy = temp;
    }
    if (dy === 0) {
        if (dx === 0) {
            return `p${period}`;
        } else if (dx === 1) {
            return `c/${period}o`;
        } else {
            return `${dx}c/${period}o`;
        }
    } else if (dx === dy) {
        if (dx === 1) {
            return `c/${period}d`;
        } else {
            return `${dx}c/${period}d`;
        }
    } else {
        return `(${dx}, ${dy})c/${period}`;
    }
}

/** Gets a human-readable description of a pattern, such as "c/4d spaceship". */
export function getDescription(type: PatternType | Identified): string {
    let out: string;
    if (type.linear) {
        if (type.disp) {
            let isStable = type.disp[0] === 0 && type.disp[1] === 0;
            out = speedToString(type.disp[0], type.disp[1], type.period) + ' ';
            if ('output' in type && type.output) {
                if (type.output.linear) {
                    if (type.output.disp) {
                        let outputIsStable = type.output.disp[0] === 0 && type.output.disp[1] === 0;
                        if ('output' in type.output && type.output.output) {
                            if (type.output.output.disp) {
                                out += `${isStable ? 'S' : 'M'}${outputIsStable ? 'S' : 'M'}${type.output.output.disp[0] === 0 && type.output.output.disp[1] === 0 ? 'S' : 'M'} breeder`;
                            } else {
                                out += `${isStable ? 'S' : 'M'}${outputIsStable ? 'S' : 'M'} breeder`;
                            }
                        }
                    } else {
                        out += `${isStable ? 'S' : 'M'} breeder`;
                    }
                } else if (type.output.disp && (type.output.disp[0] !== 0 || type.output.disp[1] !== 0)) {
                    out += isStable ? 'gun' : 'rake';
                } else {
                    out += isStable ? 'factory' : 'puffer';
                }
            } else {
                out += isStable ? 'factory' : 'puffer';
            }
        } else {
            out = `p${type.period} linear growth`;
        }
    } else if (type.disp) {
        if (type.disp[0] === 0 && type.disp[1] === 0) {
            if (type.period === 1) {
                out = `${type.pops[type.pops.length - 1]}-cell still life`;
            } else {
                out = `p${type.period} oscillator`;
            }
        } else {
            out = `${speedToString(type.disp[0], type.disp[1], type.period)} spaceship`;
        }
    } else {
        out = 'cannot identify';
    }
    if (type.stabilizedAt > 0) {
        out = 'stabilizes into ' + out;
    }
    if ('strictVolatility' in type && type.strictVolatility === 0) {
        out += ' (trivial)';
    }
    return out;
}


/** Contains information about linear-growth patterns. */
export interface LinearInfo {
    /** The period. */
    period: number;
    /** The (x, y) displacement. */
    disp: [number, number];
    /** The ash created by it. */
    ash: Pattern;
}

/** Attempts to classify a linear-growth pattern.
 * @param maxPeriodMul The maximum period multiplication for linear growth detection (for example, C4-symmetric RRG's can have a true period 4 times their given one).
 */
export function classifyLinear(p: Pattern, type: PatternType, maxPeriodMul: number): LinearInfo | undefined {
    p = p.copy().run(type.stabilizedAt).shrinkToFit();
    p.xOffset = 0;
    p.yOffset = 0;
    let engine = p.copy();
    let engineData = engine.getData();
    let width = engine.width;
    let height = engine.height;
    for (let i = 0; i < maxPeriodMul; i++) {
        p.run(type.period).shrinkToFit();
        let pData = p.getData();
        for (let y = 0; y < p.height; y++) {
            for (let x = 0; x < p.width; x++) {
                let j = 0;
                let k = y * p.width + x;
                let found = true;
                for (let row = 0; row < height; row++) {
                    let engineRow = engineData.slice(j, j + width);
                    let dataRow = pData.slice(k, k + width);
                    if (!engineRow.every((x, i) => !x || x === dataRow[i])) {
                        found = false;
                        break;
                    }
                    j += width;
                    k += p.width;
                }
                if (found) {
                    let xDisp = x + p.xOffset;
                    let yDisp = y + p.yOffset;
                    let ash = p.copy();
                    let ashData = ash.getData();
                    for (let y2 = 0; y2 < height; y2++) {
                        for (let x2 = 0; x2 < width; x2++) {
                            if (engineData[y2 * width + x2]) {
                                ashData[(y2 + y) * ash.width + (x2 + x)] = 0;
                            }
                        }
                    }
                    ash.setData(ash.height, ash.width, ashData);
                    ash.shrinkToFit();
                    return {period: (i + 1) * type.period, disp: [xDisp, yDisp], ash};
                }
            }
        }
    }
}


/** Represents statistics about oscillators. */
export interface OscillatorInfo {
    /** The average number of cells that change each generation, only for still lifes, oscillators, and spaceships. */
    heat: number;
    /** The average percentage of cells (across the whole envelope) that change each generation, only for oscillators. */
    temperature: number;
    /** The number of cells that change divided by the number of cells in the envelope, only for oscillators. */
    volatility: number;
    /** The number of cells whose period is the period of the oscillator (not a subperiod!) divided by the number of cells in the envelope, only for oscillators. */
    strictVolatility: number;
}

/** Finds the statistics of an oscillator. If given a non-oscillator or a still life, will return undefined. If given a spaceship, will only output the heat. */
export function findOscillatorInfo(type: PatternType): undefined | {heat: number} | OscillatorInfo {
    let period = type.period;
    if (period === -1 || (period === 1 && type.disp && type.disp[0] === 0 && type.disp[1] === 0)) {
        return undefined;
    }
    let oldPhases = type.phases.slice(type.stabilizedAt, type.stabilizedAt + period);
    let phases: Uint8Array[] = [];
    let minX = Math.min(...oldPhases.map(p => p.xOffset));
    let minY = Math.min(...oldPhases.map(p => p.yOffset));
    let maxX = Math.max(...oldPhases.map(p => p.xOffset + p.width));
    let maxY = Math.max(...oldPhases.map(p => p.yOffset + p.height));
    let height = maxY - minY + 1;
    let width = maxX - minX + 1;
    let size = height * width;
    for (let phase of oldPhases) {
        let p = phase.copy();
        let up = p.yOffset - minY;
        let down = height - p.height - up;
        if (down < 0) {
            down = 0;
        }
        let left = p.xOffset - minX;
        let right = width - p.width - left;
        if (right < 0) {
            right = 0;
        }
        p.expand(up, down, left, right);
        phases.push(p.getData());
    }
    let totalHeat = 0;
    for (let i = 0; i < period; i++) {
        let p = phases[i];
        let q = phases[(i + 1) % period];
        let heat = 0;
        for (let i = 0; i < p.length; i++) {
            if (p[i] !== q[i]) {
                heat++;
            }
        }
        totalHeat += heat;
    }
    let heat = totalHeat / type.period;
    if (!type.disp || (type.disp[0] !== 0 || type.disp[1] !== 0)) {
        return {heat};
    }
    let cellHistories: Uint8Array[] = [];
    for (let i = 0; i < size; i++) {
        cellHistories.push(new Uint8Array(period));
    }
    for (let i = 0; i < type.period; i++) {
        for (let j = 0; j < size; j++) {
            cellHistories[j][i] = phases[i][j];
        }
    }
    let factors: number[] = [];
    for (let i = 2; i < Math.ceil(Math.sqrt(period)); i++) {
        if (period % i === 0) {
            factors.push(i);
            factors.push(period / i);
        }
    }
    let activeCells = 0;
    let statorCells = 0;
    let strictCells = 0;
    for (let i = 0; i < size; i++) {
        let data = cellHistories[i];
        if (data.every(x => x === 0)) {
            continue;
        } else if (data.slice(1).every(x => x === data[0])) {
            statorCells++;
        } else {
            activeCells++;
            let isStrict = true;
            for (let p of factors) {
                let found = false;
                for (let i = 0; i < data.length - p; i++) {
                    if (data[i] !== data[i + p]) {
                        found = true;
                        break;
                    }
                }
                if (!found) {
                    isStrict = false;
                    break;
                }
            }
            if (isStrict) {
                strictCells++;
            }
        }
    }
    let temperature = heat / activeCells;
    let volatility = (activeCells - statorCells) / activeCells;
    let strictVolatility = strictCells / (activeCells + statorCells);
    return {heat, temperature, volatility, strictVolatility};
}


/** Represents static symmetries, the possible symmetries of a pattern if it is only viewed in one generation. */
export type StaticSymmetry = 'n' | '.c' | '.-e' | '.|e' | '.k' | 'rc' | 'rk' | '-c' | '-e' | '|c' | '|e' | '/' | '\\' | '+c' | '+-e' | '+|e' | '+k' | 'xc' | 'xk' | 'rc' | 'rk' | '*c' | '*k';
/** Represents static symmetries as well as kinetic symmetries, a superset of static symmetries that take into account patterns flipping or rotating part-way through their period. */
export type PatternSymmetry = StaticSymmetry | 'n.c' | 'n.-e' | 'n.|e' | 'n.k' | 'nrc' | 'nrk' | 'n-c' | 'n-e' | 'n|c' | 'n|e' | 'n/' | 'n\\' | '.crc' | '.c+c' | '.cxc' | '.-e+-e' | '.|e+|e' | '.krk' | '.k+k' | '.kxk' | 'rc*c' | 'rk*k' | '-c+c' | '-c+-e' | '-e+-e' | '-e+k' | '|c+c' | '|c+|e' | '|e+|e' | '|e+k' | '/xc' | '/xk' | '\\xc' | '\\xk' | '+c*c' | '+k*k' | 'xc*c' | 'xk*k';

/** The Catagolue symmetry names of all the static symmetries and kinetic symmetries. */
export const ALTERNATE_SYMMETRIES: {[K in PatternSymmetry]: string} = {
    'n': 'C1',
    '.c': 'C2_1',
    '.-e': 'C2_-2',
    '.|e': 'C2_|2',
    '.k': 'C2_4',
    'rc': 'C4_1',
    'rk': 'C4_4',
    '-c': 'D2_-1',
    '-e': 'D2_-2',
    '|c': 'D2_|1',
    '|e': 'D2_|2',
    '/': 'D2_/',
    '\\': 'D2_\\',
    '+c': 'D4_+1',
    '+-e': 'D4_-2',
    '+|e': 'D4_|2',
    '+k': 'D4_+4',
    'xc': 'D4_x1',
    'xk': 'D4_x4',
    '*c': 'D8_1',
    '*k': 'D8_4',
    'n.c': 'C1 C2_1',
    'n.-e': 'C1 C2_-',
    'n.|e': 'C1 C2_|',
    'n.k': 'C1 C2_4',
    'nrc': 'C1 C4_1',
    'nrk': 'C1 C4_4',
    'n-c': 'C1 D2_-1',
    'n-e': 'C1 D2_-2',
    'n|c': 'C1 D2_|1',
    'n|e': 'C1 D2_|2',
    'n/': 'C1 D2_/',
    'n\\': 'C1 D2_\\',
    '.crc': 'C2_1 C4_1',
    '.c+c': 'C2_1 D4_+1',
    '.cxc': 'C2_1 D4_x1',
    '.-e+-e': 'C2_- D4_-2',
    '.|e+|e': 'C2_| D4_|2',
    '.krk': 'C2_4 C4_4',
    '.k+k': 'C2_4 D4_+4',
    '.kxk': 'C2_4 D4_x4',
    'rc*c': 'C4_1 D8_1',
    'rk*k': 'C4_4 D8_4',
    '-c+c': 'D2_-1 D4_+1',
    '-c+-e': 'D2_-1 D4_-2',
    '-e+-e': 'D2_-2 D4_+2',
    '-e+k': 'D2_-2 D4_+4',
    '|c+c': 'D2_|1 D4_+1',
    '|c+|e': 'D2_|1 D4_|2',
    '|e+|e': 'D2_|2 D4_|2',
    '|e+k': 'D2_|2 D4_+4',
    '/xc': 'D2_/ D4_x1',
    '/xk': 'D2_/ D4_x4',
    '\\xc': 'D2_\\ D4_x1',
    '\\xk': 'D2_\\ D4_x4',
    '+c*c': 'D4_+1 D8_1',
    '+k*k': 'D4_+4 D8_4',
    'xc*c': 'D4_x1 D8_1',
    'xk*k': 'D4_x4 D8_4',
};

/** Finds the static symmetry of a pattern. */
export function findStaticSymmetry(p: Pattern): StaticSymmetry {
    if (p.copy().rotate180().isEqual(p)) {
        if (p.copy().rotateRight().isEqual(p)) {
            if (p.copy().flipHorizontal().isEqual(p)) {
                return p.width % 2 === 1 ? '*c' : '*k';
            } else {
                return p.width % 2 === 1 ? 'rc' : 'rk';
            }
        } else if (p.copy().flipHorizontal().isEqual(p) || p.copy().flipVertical().isEqual(p)) {
            if (p.height % 2 === 1) {
                return p.width % 2 === 1 ? '+c' : '+|e';
            } else {
                return p.width % 2 === 1 ? '+-e' : '+k';
            }
        } else if (p.copy().flipDiagonal().isEqual(p)) {
            return p.width % 2 === 1 ? 'xc' : 'xk';
        } else {
            if (p.height % 2 === 1) {
                return p.width % 2 === 1 ? '.c' : '.|e';
            } else {
                return p.width % 2 === 1 ? '.-e' : '.k';
            }
        }
    } else if (p.copy().flipVertical().isEqual(p)) {
        if (p.copy().flipHorizontal().isEqual(p)) {
            if (p.height % 2 === 1) {
                return p.width % 2 === 1 ? '+c' : '+|e';
            } else {
                return p.width % 2 === 1 ? '+-e' : '+k';
            }
        } else {
            return p.height % 2 === 1 ? '-c' : '-e';
        }
    } else if (p.copy().flipHorizontal().isEqual(p)) {
        return p.width % 2 === 1 ? '|c' : '|e';
    } else if (p.copy().flipAntiDiagonal().isEqual(p)) {
        if (p.copy().flipDiagonal().isEqual(p)) {
            return p.width % 2 === 1 ? 'xc' : 'xk';
        } else {
            return '/';
        }
    } else if (p.copy().flipDiagonal().isEqual(p)) {
        return '\\';
    } else {
        return 'n';
    }
}

/** Finds the symmetry (static or kinetic) of a pattern. */
export function findPatternSymmetry(type: PatternType): PatternSymmetry {
    let p = type.phases[0].run(type.stabilizedAt).shrinkToFit();
    if (p.isEmpty()) {
        return 'n';
    }
    let start = findStaticSymmetry(p);
    if (type.period === -1 || type.period === 1 || type.period % 2 === 1) {
        return start;
    }
    let half = p.copy().run(type.period / 2).shrinkToFit();
    p.xOffset = 0;
    p.yOffset = 0;
    half.xOffset = 0;
    half.yOffset = 0;
    if (start === 'n') {
        if (p.copy().rotate180().isEqual(half)) {
            if (p.copy().run(type.period / 4).rotateRight().isEqual(p)) {
                return p.width % 2 === 1 ? 'nrc' : 'nrk';
            } else {
                if (p.width % 2 === 1) {
                    return p.height % 2 === 1 ? 'n.c' : 'n.|e';
                } else {
                    return p.height % 2 === 1 ? 'n.-e' : 'n.k';
                }
            }
        } else if (p.copy().flipVertical().isEqual(half)) {
            return p.width % 2 === 1 ? 'n-c' : 'n-e';
        } else if (p.copy().flipHorizontal().isEqual(half)) {
            return p.height % 2 === 1 ? 'n|c' : 'n|e';
        } else if (p.copy().flipAntiDiagonal().isEqual(half)) {
            return 'n/';
        } else if (p.copy().flipDiagonal().isEqual(half)) {
            return 'n\\';
        } else {
            return 'n';
        }
    } else if (start === '.c') {
        if (p.copy().rotateRight().isEqual(half)) {
            return '.crc';
        } else if (p.copy().flipHorizontal().isEqual(half)) {
            return '.c+c';
        } else if (p.copy().flipDiagonal().isEqual(half)) {
            return '.cxc';
        } else {
            return '.c';
        }
    } else if (start === '.-e') {
        if (p.copy().flipHorizontal().isEqual(half)) {
            return '.-e+-e';
        } else {
            return '.-e';
        }
    } else if (start === '.|e') {
        if (p.copy().flipVertical().isEqual(half)) {
            return '.|e+|e';
        } else {
            return '.|e';
        }
    } else if (start === '.k') {
        if (p.copy().rotateRight().isEqual(half)) {
            return '.krk';
        } else if (p.copy().flipHorizontal().isEqual(half)) {
            return '.k+k';
        } else if (p.copy().flipDiagonal().isEqual(half)) {
            return '.kxk';
        } else {
            return '.k';
        }
    } else if (start === 'rc') {
        if (p.copy().flipHorizontal().isEqual(half)) {
            return 'rc*c';
        } else {
            return 'rc';
        }
    } else if (start === 'rk') {
        if (p.copy().flipHorizontal().isEqual(half)) {
            return 'rk*k';
        } else {
            return 'rk';
        }
    } else if (start === '-c') {
        if (p.copy().flipHorizontal().isEqual(half)) {
            return p.height % 2 === 1 ? '-c+c' : '-c+-e';
        } else {
            return '-c';
        }
    } else if (start === '-e') {
        if (p.copy().flipHorizontal().isEqual(half)) {
            return p.height % 2 === 1 ? '-e+-e' : '-e+k';
        } else {
            return '-e';
        }
    } else if (start === '|c') {
        if (p.copy().flipVertical().isEqual(half)) {
            return p.height % 2 === 1 ? '|c+c' : '|c+|e';
        } else {
            return '|c';
        }
    } else if (start === '|e') {
        if (p.copy().flipVertical().isEqual(half)) {
            return p.height % 2 === 1 ? '|e+|e' : '|e+k';
        } else {
            return '|e';
        }
    } else if (start === '/') {
        if (p.copy().flipDiagonal().isEqual(half)) {
            return p.height % 2 === 1 ? '/xc' : '/xk';
        } else {
            return '/';
        }
    } else if (start === '\\') {
        if (p.copy().flipAntiDiagonal().isEqual(half)) {
            return p.height % 2 === 1 ? '\\xc' : '\\xk';
        } else {
            return '\\';
        }
    } else if (start === '+c') {
        if (p.copy().flipDiagonal().isEqual(half)) {
            return '+c*c';
        } else {
            return '+c';
        }
    } else if (start === '+k') {
        if (p.copy().flipDiagonal().isEqual(half)) {
            return '+k*k';
        } else {
            return '+k';
        }
    } else if (start === 'xc') {
        if (p.copy().flipHorizontal().isEqual(half)) {
            return 'xc*c';
        } else {
            return 'xc';
        }
    } else if (start === 'xk') {
        if (p.copy().flipHorizontal().isEqual(half)) {
            return 'xk*k';
        } else {
            return 'xk';
        }
    } else {
        return start;
    }
}


/** An expanded version of `PatternType` containing more information. */
export interface Identified extends PatternType {
    /** A human-readable description, such as "c/4d spaceship". */
    desc: string;
    /** If it is infinite growth, this may contain the output of each stage. */
    output?: Identified;
    /** The average number of cells that change each generation, only for still lifes, oscillators, and spaceships. */
    heat?: number;
    /** The average percentage of cells (across the whole envelope) that change each generation, only for oscillators. */
    temperature?: number;
    /** The number of cells that change divided by the number of cells in the envelope, only for oscillators. */
    volatility?: number;
    /** The number of cells whose period is the period of the oscillator (not a subperiod!) divided by the number of cells in the envelope, only for oscillators. */
    strictVolatility?: number;
    /** The minimum and maximum rule that the pattern evolves the same in. */
    minmax?: Minmax;
    /** The static/kinetic symmetry of the pattern. */
    symmetry: PatternSymmetry;
}

/** Performs a complete identification of a pattern.
 * @param limit The maximum number of generations to run for.
 * @param acceptStabilized Whether to check for unstable patterns that stabilize into other patterns.
 * @param maxPeriodMul The maximum period multiplication for linear growth detection (for example, C4-symmetric RRG's can have a true period 4 times their given one).
 */
export function identify(p: Pattern, limit: number, acceptStabilized?: boolean, checkLinear?: boolean, maxPeriodMul: number = 8): Identified {
    p = p.copy().shrinkToFit();
    let type = identifyPeriodic(p, limit, acceptStabilized, checkLinear);
    let minmax: Minmax | undefined = undefined;
    try {
        minmax = findMinmax(p, type.stabilizedAt + (type.period === -1 ? limit : type.period), type);
    } catch (error) {
        if (!(error instanceof MinmaxError)) {
            throw error;
        }
    }
    let oscInfo: Partial<OscillatorInfo> = {};
    if (type.disp) {
        let data = findOscillatorInfo(type);
        if (data !== undefined) {
            oscInfo = data;
        }
    }
    let output: Identified | undefined = undefined;
    if (type.linear) {
        let data = classifyLinear(p, type, maxPeriodMul);
        if (data) {
            type.period = data.period;
            type.disp = data.disp;
            output = identify(data.ash, limit, acceptStabilized, checkLinear, maxPeriodMul);
        }
    }
    let out = {...type, output, desc: '', ...oscInfo, minmax, symmetry: findPatternSymmetry(type)};
    out.desc = getDescription(out);
    return out;
}
