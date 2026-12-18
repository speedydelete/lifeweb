
import {readFileSync} from 'node:fs';

import {createPattern} from '../core/index.js';


let base = createPattern('B3/S23');

let data = readFileSync(process.argv[2]).toString();

for (let line of data.split('\n').slice(1)) {
    line = line.replaceAll('"', '');
    if (line.startsWith('x')) {
        let index = line.indexOf('_');
        line = line.slice(index + 1);
        index = line.indexOf(',');
        line = line.slice(0, index);
        let p = base.loadApgcode(line);
        console.log(p.toRLE());
    }
}
