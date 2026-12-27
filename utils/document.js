// ================================================
// SnapID - Brazilian CPF / CNPJ Validator
// ================================================

function cleanDocument(doc) {
    return String(doc || '').replace(/\D/g, '');
}

function isValidCpf(raw) {
    const cpf = cleanDocument(raw);
    if (cpf.length !== 11 || /^(\d)\1{10}$/.test(cpf)) return false;

    let sum = 0;
    for (let i = 0; i < 9; i++) sum += parseInt(cpf[i], 10) * (10 - i);
    let rev = 11 - (sum % 11);
    if (rev >= 10) rev = 0;
    if (rev !== parseInt(cpf[9], 10)) return false;

    sum = 0;
    for (let i = 0; i < 10; i++) sum += parseInt(cpf[i], 10) * (11 - i);
    rev = 11 - (sum % 11);
    if (rev >= 10) rev = 0;
    return rev === parseInt(cpf[10], 10);
}

function isValidCnpj(raw) {
    const cnpj = cleanDocument(raw);
    if (cnpj.length !== 14 || /^(\d)\1{13}$/.test(cnpj)) return false;

    const calc = (base, weights) => {
        let sum = 0;
        for (let i = 0; i < weights.length; i++) sum += parseInt(base[i], 10) * weights[i];
        const mod = sum % 11;
        return mod < 2 ? 0 : 11 - mod;
    };

    const w1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const w2 = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
    const d1 = calc(cnpj, w1);
    const d2 = calc(cnpj, w2);
    return d1 === parseInt(cnpj[12], 10) && d2 === parseInt(cnpj[13], 10);
}

function isValidCpfCnpj(raw) {
    const clean = cleanDocument(raw);
    if (clean.length === 11) return isValidCpf(clean);
    if (clean.length === 14) return isValidCnpj(clean);
    return false;
}

module.exports = {
    cleanDocument,
    isValidCpf,
    isValidCnpj,
    isValidCpfCnpj,
};
