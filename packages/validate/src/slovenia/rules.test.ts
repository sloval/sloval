import { readdirSync, readFileSync } from 'node:fs';
import { readEslog } from '@sloval/core';
import { describe, expect, it } from 'vitest';
import { runRules, type RuleContext } from '../en16931/engine.ts';
import { SLOVENIAN_RULES } from './rules.ts';

const examples = new URL('../../../../docs/sources/eslog-2-0-guidance/primeri-davcne-kode/', import.meta.url);
const exampleNames = readdirSync(examples)
  .filter((name) => name.endsWith('.xml'))
  .sort();

const line = (categoryCode: string, rate?: string) => ({
  id: '1',
  quantity: '1',
  unitCode: 'C62',
  netAmount: 100,
  price: { netPrice: '1' },
  vat: rate === undefined ? { categoryCode } : { categoryCode, rate },
  item: { name: 'X' },
});
// The seller gives its tax number too, as bizBox requires (SI-BIZBOX-01).
const invoice = (vatId: string | undefined, categoryCode: string, rate?: string, extra: Record<string, unknown> = {}) => ({
  seller: vatId === undefined ? { name: 'S' } : { name: 'S', vatId, taxRegistrationId: vatId },
  lines: [line(categoryCode, rate)],
  vatBreakdown: [{ categoryCode, ...(rate === undefined ? {} : { rate }), ...extra }],
});
const fired = (data: unknown): [string, string | undefined][] => runRules(SLOVENIAN_RULES, data).map((finding) => [finding.rule, finding.field]);

describe('Slovenian VAT checks', () => {
  it.each(['22', '9.5', '9.50', '5', '22.00'])('accept the Slovenian standard rate %s', (rate) => {
    expect(fired(invoice('SI12345678', 'S', rate))).toEqual([]);
  });

  it('report another standard rate from a Slovenian seller, on the line and the breakdown', () => {
    expect(fired(invoice('SI12345678', 'S', '20'))).toEqual([
      ['SI-VAT-01', 'lines.0.vat.rate'],
      ['SI-VAT-01', 'vatBreakdown.0.rate'],
    ]);
  });

  it('accept a foreign rate from a seller with a foreign VAT identifier', () => {
    expect(fired(invoice('HR12345678901', 'S', '25'))).toEqual([]);
  });

  it('report category Z from a Slovenian seller', () => {
    expect(fired(invoice('si12345678', 'Z', '0')).map(([id]) => id)).toEqual(['SI-VAT-02', 'SI-VAT-02']);
    expect(fired(invoice('DE123456789', 'Z', '0'))).toEqual([]);
  });

  it('recommend a VATEX code for E, AE, K and G', () => {
    const findings = runRules(SLOVENIAN_RULES, invoice('SI12345678', 'E', '0', { exemptionReason: '94. člen ZDDV-1' }));
    expect(findings).toMatchObject([{ rule: 'SI-VAT-03', flag: 'information', field: 'vatBreakdown.0.exemptionReasonCode' }]);
    expect(fired(invoice('SI12345678', 'E', '0', { exemptionReason: 'x', exemptionReasonCode: 'VATEX-EU-132' }))).toEqual([]);
  });

  describe('bizBox', () => {
    const seller = (ids: Record<string, string>) => ({ ...invoice(undefined, 'S', '22'), seller: { name: 'S', ...ids } });
    const warned = (data: unknown, context: RuleContext = {}): (string | undefined)[] =>
      runRules(SLOVENIAN_RULES, data, context)
        .filter((finding) => finding.rule === 'SI-BIZBOX-01')
        .map((finding) => finding.field);

    it('warns when a standard rated invoice gives only one of the seller VAT identifier and tax registration identifier', () => {
      expect(warned(seller({ vatId: 'SI12345678' }))).toEqual(['seller.taxRegistrationId']);
      expect(warned(seller({ taxRegistrationId: 'SI12345678' }))).toEqual(['seller.vatId']);
      expect(warned(seller({ vatId: 'SI12345678', taxRegistrationId: 'SI12345678' }))).toEqual([]);
    });

    it('leaves a seller with neither to BR-S-2, a tax representative untried, and other categories alone', () => {
      expect(warned(seller({}))).toEqual([]);
      expect(warned({ ...seller({ vatId: 'GB123456789' }), taxRepresentative: { name: 'R', vatId: 'SI12345678' } })).toEqual([]);
      expect(warned({ ...invoice(undefined, 'E', '0'), seller: { name: 'S', vatId: 'GB123456789' } })).toEqual([]);
    });

    it('looks at document allowances and charges too, as BR-S-3 and BR-S-4 do', () => {
      const charged = { ...invoice(undefined, 'E', '0'), seller: { name: 'S', vatId: 'GB123456789' }, charges: [{ amount: 100, vatCategoryCode: 'S', vatRate: '20' }] };
      expect(warned(charged)).toEqual(['seller.taxRegistrationId']);
    });

    it('leaves UBL alone, which bizBox validates as e-SLOG only', () => {
      expect(warned(seller({ vatId: 'GB123456789' }), { syntax: 'ubl' })).toEqual([]);
      expect(warned(seller({ vatId: 'GB123456789' }), { syntax: 'eslog' })).toEqual(['seller.taxRegistrationId']);
    });
  });

  it.each(exampleNames)('find nothing wrong in the official example %s, apart from VATEX recommendations', (name) => {
    const { data } = readEslog(readFileSync(new URL(encodeURIComponent(name), examples), 'utf8'));
    expect(runRules(SLOVENIAN_RULES, data).filter((finding) => finding.flag !== 'information')).toEqual([]);
  });
});
