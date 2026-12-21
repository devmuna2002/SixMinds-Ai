import assert from 'node:assert/strict';

// Verify GPT-6 Luna standard pricing math (USD per 1M tokens)
const PRICING = { input: 0.10, cachedInput: 0.01, output: 0.50 };
function calcCost({ inputTokens = 0, cachedInputTokens = 0, outputTokens = 0 }) {
  const billableInput = Math.max(0, inputTokens - cachedInputTokens);
  return Number((
    (billableInput / 1_000_000) * PRICING.input +
    (cachedInputTokens / 1_000_000) * PRICING.cachedInput +
    (outputTokens / 1_000_000) * PRICING.output
  ).toFixed(6));
}

// Starter plan max allowance: 2M input + 500K output = $0.45
assert.equal(calcCost({ inputTokens: 2_000_000, outputTokens: 500_000 }), 0.45);
// Pro plan max allowance: 8M input + 2M output = $1.80
assert.equal(calcCost({ inputTokens: 8_000_000, outputTokens: 2_000_000 }), 1.80);
// Premium plan max allowance: 20M input + 5M output = $4.50
assert.equal(calcCost({ inputTokens: 20_000_000, outputTokens: 5_000_000 }), 4.50);
// Free plan max allowance: 300K input + 60K output = $0.06
assert.equal(calcCost({ inputTokens: 300_000, outputTokens: 60_000 }), 0.06);
// Cached input discount check: 1M cached input = $0.01
assert.equal(calcCost({ inputTokens: 1_000_000, cachedInputTokens: 1_000_000, outputTokens: 0 }), 0.01);
// Referral reward (both parties combined): 2 * (20K in + 5K out) = $0.009
assert.equal(Number((2 * calcCost({ inputTokens: 20_000, outputTokens: 5_000 })).toFixed(6)), 0.009);

console.log('6Minds Phase 1 smoke check PASSED: all GPT-6 Luna pricing & quota assertions verified.');
