import { describe, expect, it } from 'bun:test';
function metrics(rows: Array<{pnl_usd:number}>) {
  const wins = rows.filter(x => x.pnl_usd > 0);
  const losses = rows.filter(x => x.pnl_usd < 0);
  const grossWin = wins.reduce((s,x)=>s+x.pnl_usd,0);
  const grossLoss = Math.abs(losses.reduce((s,x)=>s+x.pnl_usd,0));
  return { count:rows.length, winRate:rows.length?wins.length/rows.length*100:0, pnl:rows.reduce((s,x)=>s+x.pnl_usd,0), profitFactor:grossLoss?grossWin/grossLoss:grossWin?Infinity:0 };
}
describe('Grok Arena analytics',()=>{
  it('calculates win rate, P&L and profit factor',()=>{
    expect(metrics([{pnl_usd:100},{pnl_usd:-40},{pnl_usd:20}])).toEqual({count:3,winRate:200/3,pnl:80,profitFactor:3});
  });
  it('handles an empty ledger',()=>{
    expect(metrics([])).toEqual({count:0,winRate:0,pnl:0,profitFactor:0});
  });
});
