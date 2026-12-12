import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const WORKSPACE_ROOT = process.cwd();

test('GitHub Actions workflows avoid lockfile-dependent npm cache and npm ci', () => {
  const workflowsDir = path.join(WORKSPACE_ROOT, '.github', 'workflows');
  assert.equal(fs.existsSync(workflowsDir), true, '.github/workflows directory must exist');

  const yamlFiles = fs
    .readdirSync(workflowsDir)
    .filter((f) => f.endsWith('.yml') || f.endsWith('.yaml'));
  assert.ok(yamlFiles.length > 0, 'Expected at least one GitHub Actions workflow YAML file');

  for (const file of yamlFiles) {
    const content = fs.readFileSync(path.join(workflowsDir, file), 'utf8');

    assert.equal(
      /^\s*cache\s*:/m.test(content),
      false,
      `${file} must not declare actions/setup-node cache: (fails when no lockfile is present)`
    );
    assert.equal(
      /\bnpm\s+ci\b/.test(content),
      false,
      `${file} must not run npm ci (requires package-lock.json); use npm install instead`
    );
    assert.match(
      content,
      /\bnpm\s+install\s+--legacy-peer-deps\b/,
      `${file} should install dependencies via npm install --legacy-peer-deps`
    );
  }
});

test('GitHub Pages deploy workflow configures required permissions, build command, ./dist artifact, and deploy-pages', () => {
  const deployPath = path.join(WORKSPACE_ROOT, '.github', 'workflows', 'deploy.yml');
  const content = fs.readFileSync(deployPath, 'utf8');

  assert.match(content, /contents:\s*read/);
  assert.match(content, /pages:\s*write/);
  assert.match(content, /id-token:\s*write/);
  assert.match(content, /uses:\s*actions\/setup-node@v4/);
  assert.match(content, /run:\s*(?:|\|\s*\n\s*)npm run build/);
  assert.match(content, /uses:\s*actions\/upload-pages-artifact@v3/);
  assert.match(content, /path:\s*\.\/dist(?:\s|$)/);
  assert.match(content, /uses:\s*actions\/deploy-pages@v4/);
});

test('Vite configs use relative base "./" for GitHub Pages subpath compatibility', () => {
  const viteConfig = fs.readFileSync(path.join(WORKSPACE_ROOT, 'vite.config.ts'), 'utf8');
  const singleConfig = fs.readFileSync(
    path.join(WORKSPACE_ROOT, 'vite.singlefile.config.ts'),
    'utf8'
  );

  assert.match(viteConfig, /base:\s*command\s*===\s*'build'\s*\?\s*'\.\/'\s*:\s*'\/'/);
  assert.match(viteConfig, /outDir:\s*'dist'/);
  assert.match(singleConfig, /base:\s*'\.\/'/);
  assert.match(singleConfig, /outDir:\s*'dist-single'/);
  assert.equal(/\b__dirname\b/.test(viteConfig), false, 'vite.config.ts must not use __dirname in ESM');
  assert.equal(/\b__dirname\b/.test(singleConfig), false, 'vite.singlefile.config.ts must not use __dirname in ESM');
});

test('package.json explicitly declares react-is for recharts under --legacy-peer-deps and compatible esbuild for Vite 8', () => {
  const pkg = JSON.parse(
    fs.readFileSync(path.join(WORKSPACE_ROOT, 'package.json'), 'utf8')
  ) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };

  assert.ok(
    pkg.dependencies?.['react-is'],
    'package.json dependencies must explicitly include react-is so npm install --legacy-peer-deps does not omit recharts peer dependency'
  );
  assert.ok(
    !pkg.devDependencies?.esbuild?.includes('0.25'),
    'package.json esbuild must satisfy vite@8 peerOptional (^0.27.0 || ^0.28.0)'
  );
});
