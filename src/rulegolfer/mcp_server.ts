
import {join} from 'node:path';
import {promisify} from 'node:util';

import {McpServer} from '@modelcontextprotocol/server';
import {serveStdio} from '@modelcontextprotocol/server/stdio';

import {TOOLS, TOOL_HANDLERS} from './tools.js';


let server = new McpServer(
    {
        name: 'int-ca-search',
        version: '1.0.0'
    },
    {
        capabilities: {
            tools: {},
        },
    },
);

server.server.setRequestHandler('tools/list', async () => ({
    tools: TOOLS,
}));

server.server.setRequestHandler('tools/call', async request => {
    let {name, arguments: args} = request.params;
    let handler = TOOL_HANDLERS[name];
    let result: string;
    let isError = false;
    if (handler !== undefined) {
        try {
            result = await handler(args);
            
        } catch (error) {
            isError = true;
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
        result = `Error: GeneralError: Unknown tool: '${name}'`;
    }
    return {
        isError,
        content: [{type: 'text', text: result}],
    };
});

serveStdio(() => server);
