const {createVSIX} = require('@vscode/vsce');

const platform = process.platform === 'linux' && !process.report.getReport().header.glibcVersionRuntime
  ? 'alpine' : process.platform;
const target = platform + '-' + process.arch;
createVSIX({target, packagePath: 'dwi-nov.vsix', allowMissingRepository: true, rewriteRelativeLinks: false})
  .catch(error => { console.error(error); process.exitCode = 1; });
