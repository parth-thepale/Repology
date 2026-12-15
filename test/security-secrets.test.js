import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

describe('SEC-05: Secret and credential leakage check', () => {
  const forbiddenPatterns = [
    /ghp_[a-zA-Z0-9]{36}/,
    /github_pat_[a-zA-Z0-9_]{82}/,
    /AIza[0-9A-Za-z-_]{35}/,
    /Bearer\s+ghp_/,
    /GITHUB_HUB_TOKEN/,
    /GITHUB_ANALYSIS_TOKEN/,
    /VITE_GITHUB/,
  ];

  it('ensures no hardcoded personal access tokens or server credentials exist in src/ or index.html', () => {
    const srcDir = path.resolve(__dirname, '../src');
    const files = fs.readdirSync(srcDir, { recursive: true });

    for (const file of files) {
      const fullPath = path.join(srcDir, file);
      if (fs.statSync(fullPath).isFile()) {
        const content = fs.readFileSync(fullPath, 'utf-8');
        for (const pattern of forbiddenPatterns) {
          expect(pattern.test(content)).toBe(false);
        }
        expect(content).not.toMatch(/['"]\.\.?\/.*api\/_lib/);
      }
    }

    const indexHtml = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf-8');
    for (const pattern of forbiddenPatterns) {
      expect(pattern.test(indexHtml)).toBe(false);
    }
  });

  it('ensures built dist/assets client bundles contain zero server credentials or token strings when present', () => {
    const assetsDir = path.resolve(__dirname, '../dist/assets');
    if (!fs.existsSync(assetsDir)) return;

    const files = fs.readdirSync(assetsDir);
    for (const file of files) {
      const fullPath = path.join(assetsDir, file);
      if (fs.statSync(fullPath).isFile() && /\.(js|css|mjs)$/i.test(file)) {
        const content = fs.readFileSync(fullPath, 'utf-8');
        for (const pattern of forbiddenPatterns) {
          expect(pattern.test(content)).toBe(false);
        }
      }
    }
  });
});
