// Injects BACKEND_URL env var into static/config.js before build.
// Set BACKEND_URL in Vercel environment variables.
import { writeFileSync } from 'fs';

const backendUrl = process.env.BACKEND_URL ?? '';
const content = backendUrl
	? `window.__BACKEND_URL__ = ${JSON.stringify(backendUrl)};\n`
	: `// Same-origin deployment — no backend URL override.\n`;

writeFileSync('static/static/config.js', content);
console.log(`inject:config → BACKEND_URL=${backendUrl || '(same-origin)'}`);
