// Run on the synthetic files from tests/photo-presets.js. Save copies only.
(function () {
  if (app.documents.length) throw Error('Close open documents first');
  var root = Folder.selectDialog('选择照片滤镜合成测试目录');
  if (!root) return;
  var from = new Folder(root.fullName + '/input');
  var to = new Folder(root.fullName + '/returned');
  var files = from.getFiles('preset-*.psd');
  if (!from.exists || !new File(from.fullName + '/cases.json').exists ||
      (files.length !== 19 && files.length !== 21) || to.exists || !to.create())
    throw Error('Check synthetic test folder');
  var s = stringIDToTypeID, d = null, log = [], old = app.displayDialogs;
  function start(file) {
    if (app.documents.length) throw Error('Photoshop busy');
    d = app.open(file);
    if (d.layers.length !== 2) throw Error('Expected two layers');
    d.activeLayer = d.layers[0];
  }
  function owned() {
    if (!d || app.documents.length !== 1 || d.id !== app.activeDocument.id)
      throw Error('Test document changed');
  }
  function finish() {
    if (d) { owned(); d.close(SaveOptions.DONOTSAVECHANGES); d = null; }
  }
  function read() {
    owned();
    var ref = new ActionReference();
    ref.putEnumerated(s('layer'), s('ordinal'), s('targetEnum'));
    var items = executeActionGet(ref).getList(s('adjustment'));
    if (items.getObjectType(0) !== s('photoFilter')) throw Error('Photo Filter required');
    return items.getObjectValue(0);
  }
  function check(light) {
    var a = read();
    if (a.getInteger(s('density')) !== 64 || a.getBoolean(s('preserveLuminosity')) !== light)
      throw Error('Photo Filter edit lost');
  }
  try {
    app.displayDialogs = DialogModes.NO;
    for (var i = 0; i < files.length; i++) {
      var f = files[i];
      if (!/^preset-([0-9]|1[0-8]|neutral|edit)\.psd$/.test(f.name)) throw Error('Unexpected file');
      var dest = new File(to.fullName + '/' + f.name);
      if (dest.exists) throw Error('Output exists');
      start(f);
      var a = read(), light = !a.getBoolean(s('preserveLuminosity'));
      a.putInteger(s('density'), 64);
      a.putBoolean(s('preserveLuminosity'), light);
      var cmd = new ActionDescriptor(), target = new ActionReference();
      target.putEnumerated(s('adjustmentLayer'), s('ordinal'), s('targetEnum'));
      cmd.putReference(s('null'), target);
      cmd.putObject(s('to'), s('photoFilter'), a);
      owned();
      executeAction(s('set'), cmd, DialogModes.NO);
      check(light);
      var options = new PhotoshopSaveOptions();
      options.layers = true;
      options.embedColorProfile = true;
      d.saveAs(dest, options, true, Extension.LOWERCASE);
      finish();
      start(dest);
      check(light);
      finish();
    }
    log.push(files.length + ' photo filters edited, saved and reopened.');
  } finally {
    try { finish(); } finally { app.displayDialogs = old; }
  }
  alert(log.join('\n'));
})();
