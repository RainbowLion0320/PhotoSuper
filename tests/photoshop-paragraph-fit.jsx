// Only run on the generated paragraph-fit.js controls.
(function () {
  if (app.documents.length) throw Error('Close other documents first.');
  var root = Folder.selectDialog('选择段落适配样稿目录');
  if (!root) return;
  var dir = new Folder(root.fullName + '/native'),
    d = null,
    log = [],
    old = app.displayDialogs;
  if (dir.exists || !dir.create()) throw Error('Use a fresh test directory.');
  function owned() {
    if (!d || app.documents.length !== 1 || app.activeDocument.id !== d.id) throw Error('Check active document');
    return d;
  }
  function load(f) {
    if (!f.exists || d || app.documents.length) throw Error('Check ' + f.name);
    d = app.open(f);
    if (d.layers.length !== 65) throw Error('Unexpected layers');
  }
  function finish() {
    if (d) {
      owned().close(SaveOptions.DONOTSAVECHANGES);
      d = null;
    }
  }
  function keep(name) {
    var dest = new File(dir.fullName + '/' + name + '.psd'),
      o = new PhotoshopSaveOptions();
    if (dest.exists) throw Error('Use a fresh directory');
    o.layers = true;
    owned().saveAs(dest, o, true, Extension.LOWERCASE);
    return dest;
  }
  function all(change) {
    var count = 0;
    for (var i = 0; i < d.layers.length; i++) {
      var layer = d.layers[i];
      if (layer.kind !== LayerKind.TEXT) continue;
      if (!/^P1\d\d$/.test(layer.name) || layer.textItem.kind !== TextType.PARAGRAPHTEXT)
        throw Error('Not a test frame');
      owned().activeLayer = layer;
      change(layer.textItem);
      count++;
    }
    if (count !== 64) throw Error('Missing type layers');
    return count;
  }
  function recompose(t) {
    var a = t.antiAliasMethod;
    t.antiAliasMethod = a === AntiAlias.SHARP ? AntiAlias.SMOOTH : AntiAlias.SHARP;
    t.antiAliasMethod = a;
  }
  function grow(t) {
    t.height = new UnitValue(900, 'px');
  }
  function change(t) {
    var value = t.contents + '!';
    t.contents = value;
    if (t.contents !== value) throw Error('Text edit failed');
  }
  try {
    app.displayDialogs = DialogModes.NO;
    for (var j = 0; j < 2; j++) {
      var name = j ? 'every' : 'single';
      load(new File(root.fullName + '/' + name + '.psd'));
      all(recompose);
      var saved = keep(name + '-host');
      finish();
      load(saved);
      all(grow);
      keep(name + '-long');
      log.push(name + ' edited ' + all(change));
      keep(name + '-edited');
      finish();
    }
  } finally {
    try {
      finish();
    } finally {
      app.displayDialogs = old;
    }
  }
  alert(log.join('\n'));
})();
