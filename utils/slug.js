function slugify(text) {
    return text
        .toString()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '') // Remove accents
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9 ]/g, '')      // Remove special characters
        .replace(/\s+/g, '-');           // Replace spaces with hyphens
}

module.exports = { slugify };
