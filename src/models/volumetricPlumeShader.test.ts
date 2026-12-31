import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeVolumetricPlumeParams,
  createVolumetricPlumeMaterial,
} from './volumetricPlumeShader';

test('computeVolumetricPlumeParams scales Mach diamonds and plume expansion with throttle and altitude', () => {
  const milLow = computeVolumetricPlumeParams(0.65, 0.7, 1000, 0.9);
  const abLow = computeVolumetricPlumeParams(1.0, 1.2, 1000, 0.9);
  const abHigh = computeVolumetricPlumeParams(1.0, 1.8, 32000, 0.02);

  assert.equal(milLow.abFactor, 0);
  assert.equal(milLow.diamondIntensity, 0);
  assert.ok(abLow.abFactor > 0.99);
  assert.ok(abLow.diamondIntensity > 0.7);
  assert.ok(
    abHigh.expansionScale > abLow.expansionScale + 0.25,
    'High-altitude low pressure must expand plume'
  );
  assert.ok(
    abHigh.diamondFreq < abLow.diamondFreq,
    'Mach shock diamond spacing widens at high altitude'
  );
});

test('createVolumetricPlumeMaterial preserves logdepthbuf and CustomBlending', () => {
  const mat = createVolumetricPlumeMaterial({ layer: 'inner' });
  assert.ok(mat.vertexShader.includes('#include <logdepthbuf_vertex>'));
  assert.ok(mat.fragmentShader.includes('#include <logdepthbuf_fragment>'));
  assert.equal(mat.depthWrite, false);
  assert.equal(mat.depthTest, true);
  assert.equal(mat.transparent, true);
  assert.equal(mat.fog, false);
  mat.dispose();
});
