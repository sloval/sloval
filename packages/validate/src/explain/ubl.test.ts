import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { cenSchematron } from '../../../../scripts/peppol-sources.ts';
import { explainUblSyntaxRule } from './ubl.ts';

// The CEN syntax rules for UBL, read from the Schematron in docs/sources with their official text.
const schematron = readFileSync(cenSchematron('CEN-EN16931-UBL.sch'), 'utf8');
const rules = [...schematron.matchAll(/<assert\b[^>]*\bid="(UBL-[A-Z]+-\d+)"[^>]*>([^<]*)<\/assert>/g)].map(([, id = '', text = '']) => [id, text.trim().replace(/^\[[^\]]*\]-/, '')] as const);

describe('the CEN UBL syntax rule explanations', () => {
  it('cover every family in the Schematron', () => {
    expect(new Set(rules.map(([id]) => id.replace(/-\d+$/, '')))).toEqual(new Set(['UBL-CR', 'UBL-SR', 'UBL-DT']));
    expect(rules.length).toBeGreaterThan(700);
  });

  it('explain every rule in English and Slovene, with its official text where the family shares one', () => {
    for (const [id, text] of rules) {
      const explained = explainUblSyntaxRule(id, text);
      expect(explained, id).toBeDefined();
      expect(explained?.message.sl, id).not.toBe(explained?.message.en);
      expect(explained?.fix.sl, id).not.toBe(explained?.fix.en);
    }
    expect(explainUblSyntaxRule('UBL-CR-001', 'A UBL invoice should not include extensions')?.message.en).toContain('should not include extensions');
  });

  it('know nothing of other codes', () => {
    expect(explainUblSyntaxRule('BR-07', 'text')).toBeUndefined();
    expect(explainUblSyntaxRule('PEPPOL-EN16931-R001', 'text')).toBeUndefined();
    expect(explainUblSyntaxRule('UBL-XX-01', 'text')).toBeUndefined();
  });
});
