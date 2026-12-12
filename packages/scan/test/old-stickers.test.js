import { it, expect } from 'vitest';
import { parseLabel } from '../src';
const REAL = [
  '203~520~1~212~~4804\\140~snp',
  '180~310~1~183~~k5209/6su~kxzbgpl',
  '230~200~1~183~~K/5201/2T~K/XZ/ABH',
  '248~460~1~183~~k/5210/44t~k/xz39.05',
  '255~430~1~183~~K5210/1SH~KSAUL',
  '252~20~3~183~~k5210/11p~lkqr',
  '1942~1110~1~183~~K5209237SP~W/324.650',
  '202~24~12~183~~K5208/K-LT~W/LP/B',
  '203~220~1~212~~K/5011/50T~K/LAL-',
  '255~312~1~183~~K/5208/2T~KXZ86.25',
  '203~480~1~183~~k5010/73/t~k/sah',
  // fields starting with A / N / O, which an "international" keyboard merges with the "~" before them
  '203~520~1~183~~N5210/2T~OXD',
  '320~1450~1~183~~A/5208~ANTQ',
];
const KEYBOARDS = {
  exact: (q) => q,
  dash: (q) => q.replace(/~/g, '-'),
  backtick: (q) => q.replace(/~/g, '`'),
  caret: (q) => q.replace(/~/g, '^'),
  ukPipe: (q) => q.replace(/~/g, '|'),
  ukNot: (q) => q.replace(/~/g, '¬'),
  capsLost: (q) => q.toLowerCase(),
  capsOn: (q) => q.toUpperCase(),
  international: (q) =>
    q.replace(
      /~([AaNnOo])/g,
      (_, c) => ({ A: 'Ã', a: 'ã', N: 'Ñ', n: 'ñ', O: 'Õ', o: 'õ' })[c],
    ),
};
for (const [keyboard, transform] of Object.entries(KEYBOARDS))
  it(keyboard + ' reads the old price and article code', () => {
    for (const raw of REAL) {
      const p = parseLabel(transform(raw));
      expect(p.icode).toBe(raw.split('~')[0]);
      expect(p.rate).toBe(raw.split('~')[1]);
    }
  });
