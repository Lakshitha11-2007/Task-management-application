// Tiny JSON-file database (no native modules, works everywhere)
const fs = require('fs');
const path = require('path');
const FILE = path.join(__dirname, 'data', 'db.json');

let data = { users: [], tasks: [], seq: { user: 0, task: 0 } };

function load() {
  fs.mkdirSync(path.dirname(FILE), { recursive: true });
  if (fs.existsSync(FILE)) data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
}
function save() {
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, FILE);
}
load();

module.exports = {
  get data() { return data; },
  save,
  nextId(kind) { data.seq[kind] += 1; return data.seq[kind]; }
};
