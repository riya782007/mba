// Vercel Function entry: every request is rewritten here (vercel.json) and handled
// by the compiled NestJS application in dist/.
const { handle } = require('../dist/serverless.js');

module.exports = (request, response) => handle(request, response);
