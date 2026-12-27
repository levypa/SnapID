const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { cleanDocument, isValidCpf, isValidCnpj, isValidCpfCnpj } = require('../utils/document');
const { slugify } = require('../utils/slug');

describe('Document Validator (CPF/CNPJ)', () => {
    it('strips non-digit characters cleanly', () => {
        assert.equal(cleanDocument('529.982.247-25'), '52998224725');
        assert.equal(cleanDocument('11.222.333/0001-81'), '11222333000181');
    });

    it('accepts valid CPFs and rejects invalid or repeated-digit CPFs', () => {
        assert.equal(isValidCpf('52998224725'), true);
        assert.equal(isValidCpf('529.982.247-25'), true);
        assert.equal(isValidCpf('111.111.111-11'), false);
        assert.equal(isValidCpf('12345678900'), false);
        assert.equal(isValidCpf('123'), false);
    });

    it('accepts valid CNPJs and rejects invalid CNPJs', () => {
        assert.equal(isValidCnpj('11.222.333/0001-81'), true);
        assert.equal(isValidCnpj('11222333000182'), false);
        assert.equal(isValidCnpj('00000000000000'), false);
    });

    it('validates either CPF or CNPJ via isValidCpfCnpj', () => {
        assert.equal(isValidCpfCnpj('529.982.247-25'), true);
        assert.equal(isValidCpfCnpj('11.222.333/0001-81'), true);
        assert.equal(isValidCpfCnpj(''), false);
        assert.equal(isValidCpfCnpj('999.999.999-99'), false);
    });
});

describe('Slug Utility', () => {
    it('normalizes accents, spaces, and special characters', () => {
        assert.equal(slugify('Minha Empresa 2026!'), 'minha-empresa-2026');
        assert.equal(slugify('Ação & Reação'), 'acao-reacao');
    });
});
