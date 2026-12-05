
import {join} from 'node:path';
import * as fs from 'node:fs/promises';
import {createInterface} from 'node:readline/promises';

import {Options, Message, Tool, ToolCall, Ollama} from 'ollama';

import {RuleError, MAPPattern, createMAPPattern} from '../core/index.js';
import {DEFAULT_SOUP_COUNT, soupSearch} from './soup_search.js';


const MODEL = process.argv[2];

const OPTIONS: Partial<Options> = {
    temperature: 0.2,
    num_ctx: 16384,
    num_predict: 3072,
};

const STEP_LIMIT = Infinity;


const BASE_PATH = join(import.meta.dirname, '..', '..', 'src', 'rulegolfer');

const SYSTEM_PROMPT = (await fs.readFile(join(BASE_PATH, 'prompt.md'))).toString();

const TOOLS: Tool[] = [
    {
        type: 'function',
        function: {
            name: 'soup_search',
            description: `Check an INT rule for its properties and common objects by running random patterns (aka soups) until they stabilize. Returns an object frequency list and information about how chaotic the rule is. Soups can occasionally be misclassified as explosive.`,
            parameters: {
                type: 'object',
                required: ['rule'],
                properties: {
                    rule: {
                        type: 'string', description: `INT rule`,
                    },
                    soups: {
                        type: 'number', description: `Number of soups to run (default ${DEFAULT_SOUP_COUNT})`,
                    },
                },
            },
        },
    },
    {
        type: 'function',
        function: {
            name: 'check_rule',
            description: `Checks an INT rule to make sure it can support spaceships and doesn't contain any likely-explosive conditions. ALWAYS CALL THIS TOOL AND EXAMINE ITS OUTPUT BEFORE RUNNING THE \`soup_search\` tool.`,
            parameters: {
                type: 'object',
                required: ['rule'],
                properties: {
                    rule: {
                        type: 'string', description: `INT rule`,
                    },
                },
            },
        },
    }
];


const TOOL_HANDLERS: {[key: string]: (args: any) => Promise<string>} = {

    soup_search: soupSearch,

    async check_rule(args: {rule: string}): Promise<string> {
        let p = createMAPPattern(args.rule);
        if (!(p instanceof MAPPattern && p.rule.symmetry === 'D8')) {
            throw new RuleError(`Rule must be an INT rule`);
        }
        let B1c = Boolean(p.trs[0b000_000_001]);
        let B1e = Boolean(p.trs[0b000_000_010]);
        let B2a = Boolean(p.trs[0b000_000_011]);
        let B2c = Boolean(p.trs[0b000_000_101]);
        let B2e = Boolean(p.trs[0b000_001_010]);
        let B3a = Boolean(p.trs[0b000_001_011]);
        let B3i = Boolean(p.trs[0b000_000_111]);
        if (B1c) {
            return 'Rule contains B1c';
        } else if (B1e) {
            return 'Rule contains B1e';
        } else if (B2a) {
            return 'Rule contains B2a';
        } else if ((B2c || B3i) && (B2e || B3a)) {
            return 'Rule can have spaceships';
        } else {
            return 'Rule cannot have spaceships';
        }
    }

};


let ollama = new Ollama({
    host: 'http://127.0.0.1:11434',
});

async function runModel(messages: Message[]): Promise<Message> {
    let stream = await ollama.chat({
        model: MODEL,
        options: OPTIONS,
        tools: TOOLS,
        think: true,
        stream: true,
        messages,
    });
    let thinking = '';
    let content = '';
    let toolCalls: ToolCall[] = [];
    let printedThinkingHeader = false;
    let printedContentHeader = false;
    for await (let chunk of stream) {
        let msg = chunk.message;
        if (msg.thinking) {
            thinking += msg.thinking;
            if (!printedThinkingHeader) {
                process.stdout.write('\x1b[1;90mThinking...\n\x1b[0m\x1b[90m');
                printedThinkingHeader = true;
            }
            process.stdout.write(msg.thinking);
        }
        if (msg.content) {
            content += msg.content;
            if (printedThinkingHeader && !printedContentHeader) {
                process.stdout.write('\x1b[0m\x1b[90m...done thinking.\x1b[0m\n');
                printedContentHeader = true;
            }
            process.stdout.write(msg.content);
        }
        if (msg.tool_calls) {
            for (let call of msg.tool_calls) {
                toolCalls.push(call);
            }
        }
    }
    process.stdout.write('\x1b[0m\n');
    return {
        role: 'assistant',
        content,
        thinking,
        tool_calls: toolCalls,
    };
}

let readline = createInterface({
    input: process.stdin,
    output: process.stdout,
});
readline.on('SIGINT', () => {
    process.stdout.write('\n');
    process.exit(0);
});

let messages: Message[] = [
    {role: 'system', content: SYSTEM_PROMPT},
];

async function getAndRunMessage(): Promise<boolean> {
    let input = (await readline.question('>>> ')).trim();
    if (input.length === 0) {
        return false;
    }
    if (input.startsWith('/')) {
        let command = input.slice(1);
        if (command === 'exit' || command === 'quit') {
            return true;
        } else {
            console.log(`Invalid command`);
            return false;
        }
    }
    messages.push({role: 'user', content: input});
    for (let step = 0; step < STEP_LIMIT; step++) {
        let message = await runModel(messages);
        messages.push(message);
        let calls = message.tool_calls;
        if (!calls || calls.length === 0) {
            break;
        }
        for (let call of calls) {
            console.log(`\n\x1b[94mTool call: ${call.function.name}(${JSON.stringify(call.function.arguments)})\x1b[0m`);
            let handler = TOOL_HANDLERS[call.function.name];
            let result: string;
            if (handler !== undefined) {
                try {
                    result = await handler(call.function.arguments);
                } catch (error) {
                    if (!(error instanceof Error)) {
                        result = `Error: GeneralError: ${error}`;
                    } else {
                        let name = Object.prototype.toString.call(error);
                        if (name === 'Error') {
                            name = 'GeneralError';
                        }
                        result = `Error: ${name}: ${error.message}`;
                    }
                }
            } else {
                result = `Error: GeneralError: Unknown tool: '${call.function.name}'`;
            }
            console.log(`\x1b[94mTool result:\n${result}\x1b[0m`);
            messages.push({
                role: 'tool',
                tool_name: call.function.name,
                content: result,
            });
        }
        if (calls.length > 0) {
            process.stdout.write('\n');
        }
    }
    return false;
}

try {
    while (true) {
        let stop = await getAndRunMessage();
        if (stop) {
            break;
        }
    }
} finally {
    readline.close();
}
