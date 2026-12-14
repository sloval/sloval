import { readFileSync } from 'node:fs';
import { parseXml, type XmlTreeNode } from '@sloval/core';
import { describe, expect, it } from 'vitest';
import { CONFIGURATION } from '../../../../scripts/kosit-lib.ts';
import { peppolFile } from '../../../../scripts/peppol-sources.ts';
import { explainPeppolRule, PEPPOL_EXPLANATIONS } from './peppol.ts';

// The Peppol rules are read from Peppol's Schematron, downloaded before the tests run
// (scripts/peppol-sources.ts), so a new Peppol release with new rules fails here until they are explained.
const schematron = peppolFile('rules/sch/PEPPOL-EN16931-UBL.sch');

function asserts(node: XmlTreeNode): XmlTreeNode[] {
  return [...(node.name === 'assert' ? [node] : []), ...node.children.flatMap(asserts)];
}

const rules = asserts(parseXml(readFileSync(schematron, 'utf8')));
const ids = rules.map((node) => node.attributes.find((each) => each.name === 'id')?.value ?? '');
const peppolIds = [...new Set(ids.filter((id) => id.startsWith('PEPPOL-')))];

describe('the Peppol explanations', () => {
  it('cover exactly the Peppol rules, leaving the national rules to KoSIT', () => {
    expect(peppolIds).toHaveLength(63);
    expect(Object.keys(PEPPOL_EXPLANATIONS).sort()).toEqual([...peppolIds].sort());
    expect(ids.filter((id) => !id.startsWith('PEPPOL-') && !/^[A-Z]{2}-[RS]-[A-Z]?\d{2,3}(-\d)?$/.test(id))).toEqual([]);
  });

  it.each(peppolIds)('explain %s in English and Slovene', (id) => {
    const explained = explainPeppolRule(id);
    for (const [en, sl] of [
      [explained?.message.en, explained?.message.sl],
      [explained?.fix.en, explained?.fix.sl],
    ]) {
      expect(en?.trim().length).toBeGreaterThan(10);
      expect(sl?.trim().length).toBeGreaterThan(10);
      expect(sl).not.toBe(en);
    }
  });

  // The explanation repeats this rule's codes and countries, so a change of the rule must reach it.
  it('follow PEPPOL-EN16931-P0112 as it is now', () => {
    const condition = (id: string): string | undefined => {
      const rule = rules.find((node) => node.attributes.some((each) => each.name === 'id' && each.value === id));
      return rule?.attributes.find((each) => each.name === 'test')?.value.replace(/\s+/g, ' ').trim();
    };
    expect(condition('PEPPOL-EN16931-P0112')).toBe(
      "not(normalize-space(.) = '326' or normalize-space(.) = '384' or normalize-space(.) = '389') or ($supplierCountryIsDE and $customerCountryIsDE) or (normalize-space(.) = '384' and $supplierCountry = 'SK' and $customerCountry = 'SK')",
    );
    const message = explainPeppolRule('PEPPOL-EN16931-P0112')?.message;
    for (const code of ['326', '384', '389']) {
      expect(message?.en).toContain(code);
      expect(message?.sl).toContain(code);
    }
    // The fix says that 389 isn't on the list of PEPPOL-EN16931-P0100.
    expect(condition('PEPPOL-EN16931-P0100')).toMatch(/\b380\b/);
    expect(condition('PEPPOL-EN16931-P0100')).not.toMatch(/\b389\b/);
    // The message says that KoSIT's rules don't have the Slovak exception. When this fails because
    // the pin moved to a configuration that has it, take that sentence out of both languages.
    expect(CONFIGURATION.url).toContain('/release-3.0.21/');
  });

  it('know nothing of other codes', () => {
    expect(explainPeppolRule('NL-R-003')).toBeUndefined();
    expect(explainPeppolRule('BR-07')).toBeUndefined();
    expect(explainPeppolRule('constructor')).toBeUndefined();
  });
});
