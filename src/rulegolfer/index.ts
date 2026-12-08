
import {join} from 'node:path';
import * as fs from 'node:fs/promises';
import {createInterface} from 'node:readline/promises';

import {Options, Message, ToolCall, Ollama} from 'ollama';

import {TOOLS, TOOL_HANDLERS} from './tools.js';
import {Tool} from '@modelcontextprotocol/server';


const MODEL = process.argv[2];

const OPTIONS: Partial<Options> = {
    num_ctx: Number(process.argv[3]),
    num_predict: -1,
    temperature: 1.0,
    top_p: 0.95,
    top_k: 20,
    min_p: 0.0,
    repeat_penalty: 1.0,
    presence_penalty: 0.0,
};

const STEP_LIMIT = Infinity;


const BASE_PATH = join(import.meta.dirname, '..', '..', 'src', 'rulegolfer');

const SYSTEM_PROMPT = (await fs.readFile(join(BASE_PATH, 'prompt.md'))).toString();


let ollama = new Ollama({
    host: 'http://127.0.0.1:11434',
});

async function runModel(messages: Message[]): Promise<Message> {
    let stream = await ollama.chat({
        model: MODEL,
        options: OPTIONS,
        tools: TOOLS.map(tool => ({
            type: 'function',
            function: {
                name: tool.name,
                description: tool.description,
                parameters: tool.inputSchema as any,
            },
        })),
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
                process.stdout.write('\n\x1b[0m\x1b[1;90m...done thinking.\x1b[0m\n');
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
                        let name = Object.prototype.toString.call(error).slice('[object '.length, -1);
                        if (name === 'Error') {
                            name = 'GeneralError';
                        }
                        let message = error.message;
                        if (message.includes('ETIMEDOUT')) {
                            message = 'Timed out';
                        }
                        result = `Error: ${name}: ${message}`;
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
