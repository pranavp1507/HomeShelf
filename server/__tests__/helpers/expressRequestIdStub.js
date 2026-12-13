// express-request-id@3 is ESM-only; jest runs CJS. Test-only stand-in with the same behaviour.
const { randomUUID } = require('crypto');
module.exports = () => (req, _res, next) => { req.id = randomUUID(); next(); };
module.exports.default = module.exports;
