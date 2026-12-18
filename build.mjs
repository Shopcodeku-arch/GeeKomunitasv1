import fs from 'fs';
import path from 'path';

fs.rmSync('dist', { recursive: true, force: true });
fs.mkdirSync('dist', { recursive: true });

fs.copyFileSync('index.html', path.join('dist', 'index.html'));
fs.cpSync('panel', path.join('dist', 'panel'), { recursive: true });
fs.cpSync('music', path.join('dist', 'music'), { recursive: true });
if (fs.existsSync(path.join('public', 'assets'))) {
  fs.cpSync(path.join('public', 'assets'), path.join('dist', 'assets'), { recursive: true });
}

console.log('Build complete: static files copied to dist/');
