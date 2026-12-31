import fs from 'node:fs';
const [capture,reply]=process.argv.slice(2);
fs.writeFileSync(capture,fs.readFileSync(0));
console.log(fs.readFileSync(reply,'utf8'));
