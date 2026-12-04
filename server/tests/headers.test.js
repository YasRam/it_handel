/**
 * Content Security Policy: only what the app needs is allowed.
 * Run with: cd server && npm test
 */
process.env.NODE_ENV = 'test';

const { describe, it } = require('node:test');
const assert = require('node:assert');
const request = require('supertest');
const app = require('../app');

const directives = (header) => Object.fromEntries(header.split(';').map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));

describe('Content Security Policy', () => {
  it('allows map drawings as blob: images but no other image hosts', async () => {
    const csp = directives((await request(app).get('/api/me')).headers['content-security-policy']);
    assert.deepStrictEqual(csp['img-src'].sort(), ["'self'", 'blob:', 'data:'].sort());
  });

  it('limits fonts and styles to Google Fonts instead of any https: origin', async () => {
    const csp = directives((await request(app).get('/api/me')).headers['content-security-policy']);
    assert.ok(!csp['style-src'].includes('https:'));
    assert.ok(!csp['font-src'].includes('https:'));
    assert.ok(csp['font-src'].includes('https://fonts.gstatic.com'));
  });

  it('keeps scripts and framing locked to the same origin', async () => {
    const csp = directives((await request(app).get('/api/me')).headers['content-security-policy']);
    assert.deepStrictEqual(csp['script-src'], ["'self'"]);
    assert.deepStrictEqual(csp['frame-ancestors'], ["'self'"]);
    assert.deepStrictEqual(csp['object-src'], ["'none'"]);
  });
});
