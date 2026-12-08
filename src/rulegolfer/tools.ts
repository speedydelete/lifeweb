
import {join} from 'node:path';
import {promisify} from 'node:util';
import {execFile} from 'node:child_process';

import {HandlerResultTypeMap} from '@modelcontextprotocol/server';
import {Tool} from 'ollama';

import {INT, arrayToTransitions} from '../core/index.js';
import {parseRule} from './soup_search.js';

let execFileAsync = promisify(execFile);


export const TOOLS: HandlerResultTypeMap['tools/list']['tools'][number][] = [];
export const TOOL_HANDLERS: {[key: string]: (args: any) => Promise<string>} = {};


function getTransitions(rule: string): string[] {
    let trs = parseRule(rule).trs;
    let data = arrayToTransitions(trs, INT);
    if (data === false) {
        throw new Error('arrayToTransitions failed');
    }
    return data[0].map(x => 'B' + x).concat(data[1].map(x => 'S' + x));
}


TOOLS.push({
    name: 'get_rule_info',
    description: `Checks an INT rule to make sure it can support spaceships and doesn't contain any likely-explosive conditions, and gets information about its transitions. Completes instantly, no penalty or latency, use this as often as you want. Also gets the transitions of that rule, so can be used for general utility as well as checking. IMPORTANT: ALWAYS CALL THIS TOOL AND EXAMINE ITS OUTPUT BEFORE RUNNING THE \`soup_search\` TOOL.`,
    inputSchema: {
        type: 'object',
        required: ['rule'],
        properties: {
            rule: {
                type: 'string',
                description: `INT rule`,
            },
        },
    },
});

TOOL_HANDLERS['get_rule_info'] = async (args: {rule: string}): Promise<string> => {
    let p = parseRule(args.rule);
    let B0 = Boolean(p.trs[0b000_000_000]);
    let B1c = Boolean(p.trs[0b000_000_001]);
    let B1e = Boolean(p.trs[0b000_000_010]);
    let B2a = Boolean(p.trs[0b000_000_011]);
    let B2c = Boolean(p.trs[0b000_000_101]);
    let B2e = Boolean(p.trs[0b000_001_010]);
    let B3a = Boolean(p.trs[0b000_001_011]);
    let B3i = Boolean(p.trs[0b000_000_111]);
    let lines: string[] = [];
    if (B0) {
        return `Rule contains B0 and will break the simulator`;
    } else if (B1c) {
        lines.push('Rule contains B1c and is definitely explosive');
    } else if (B1e) {
        lines.push('Rule contains B1e and is almost certainly explosive');
    } else if (B2a) {
        lines.push('Rule contains B2a and is almost certainly explosive');
    } else if ((B2c || B3i) && (B2e || B3a)) {
        lines.push('Rule can have spaceships');
    } else {
        lines.push('Rule cannot have spaceships and is definitely stable');
    }
    let trs = getTransitions(args.rule);
    let bTrsCount = trs.filter(x => x.startsWith('B')).length;
    let sTrsCount = trs.filter(x => x.startsWith('S')).length;
    lines.push(`${trs.length} total transitions (${bTrsCount} birth transitions, ${sTrsCount} survival transitions)`);
    lines.push(`Transitions: ${trs.join(', ')}`);
    return lines.join('\n');
}


TOOLS.push({
    name: 'soup_search',
    description: `Check an INT rule for its properties and common objects by running random patterns (aka soups) until they stabilize (specifically, 16x16 random patterns are run). Returns an object frequency list and information about how chaotic the rule is. Soups can occasionally be misclassified as explosive. Time limit of approximately 1 minute, this can be exceeded either by explosive rules or by passing too many soups.`,
    inputSchema: {
        type: 'object',
        required: ['rule', 'soups'],
        properties: {
            rule: {
                type: 'string',
                description: `INT rule`,
            },
            soups: {
                type: 'number',
                description: `Number of soups to run`,
            },
        },
    },
});

TOOL_HANDLERS['soup_search'] = async (args: {rule: string, soups?: number}): Promise<string> => {
    // make sure it doesn't error
    parseRule(args.rule);
    let execPath = join(import.meta.dirname, 'soup_search.js');
    let command = `node ${execPath} ${args.rule} ${args.soups}`;
    let {stdout, stderr} = await execFileAsync(command, {timeout: 60000});
    return stdout + '\n' + stderr;
}
