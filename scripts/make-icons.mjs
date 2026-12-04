import sharp from 'sharp';
import { mkdirSync, writeFileSync } from 'node:fs';

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
<rect width="512" height="512" rx="112" fill="#0b1220"/>
<path d="M286 64 140 288h96l-30 160 166-232h-100z" fill="#2dd4bf"/>
</svg>`;

mkdirSync('public', { recursive: true });
writeFileSync('public/icon.svg', svg);
for (const [name, size] of [['icon-192.png', 192], ['icon-512.png', 512], ['apple-touch-icon.png', 180]]) {
  await sharp(Buffer.from(svg)).resize(size, size).png().toFile(`public/${name}`);
}
console.log('icons written');
