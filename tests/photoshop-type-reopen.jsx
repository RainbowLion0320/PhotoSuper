// Run twice from Photoshop on the synthetic directory from type-reopen.js.
(function () {
  if (app.documents.length) throw Error('Close open documents first.');
  var root = Folder.selectDialog('选择文字重开测试目录');
  if (!root) return;
  var second = new File(root.fullName + '/manifest.json').exists;
  var from = new Folder(root.fullName + (second ? '/edited' : '/initial'));
  var to = new Folder(root.fullName + (second ? '/returned' : '/adobe'));
  var files = from.getFiles('*.psd');
  if (!from.exists || files.length !== (second ? 34 : 12) || to.exists || !to.create())
    throw Error('Check synthetic test folder');
  var log = [],
    d = null,
    prev = app.displayDialogs;
  function openFile(f) {
    if (app.documents.length) throw Error('Photoshop busy');
    d = app.open(f);
  }
  function finish() {
    if (d && app.documents.length && d.id === app.activeDocument.id) d.close(SaveOptions.DONOTSAVECHANGES);
    d = null;
  }
  function copy(f) {
    var o = new PhotoshopSaveOptions();
    o.layers = true;
    if (f.exists || app.activeDocument.id !== d.id) throw Error('Unsafe copy');
    d.saveAs(f, o, true, Extension.LOWERCASE);
  }
  function change(expect, next) {
    var l = d.layers.getByName('TypeTarget');
    if (!l || l.kind !== LayerKind.TEXT || l.textItem.contents !== expect) throw Error('Text not editable');
    d.activeLayer = l;
    l.textItem.contents = next;
    if (l.textItem.contents !== next) throw Error('Text change failed');
  }
  try {
    app.displayDialogs = DialogModes.NO;
    for (var i = 0; i < files.length; i++) {
      var f = files[i],
        name = f.name;
      if (!/^(point|box|partial|warp|curve|modern)-(8|16)(-path|-edit|-optical)?\.psd$/.test(name))
        throw Error('Unexpected test file');
      try {
        openFile(f);
        if (second) {
          var l = d.layers[0],
            v = l.visible;
          l.visible = !v;
          l.visible = v;
          copy(new File(to.fullName + '/before-' + name));
        }
        var old = second ? 'Text S' : 'Text';
        var next = old + ' P';
        change(old, next);
        var saved = new File(to.fullName + '/' + name);
        copy(saved);
        finish();
        openFile(saved);
        change(next, next + '!');
      } catch (e) {
        log.push(name + ' ' + e.message + ' @' + e.line);
      } finally {
        finish();
      }
    }
  } finally {
    app.displayDialogs = prev;
  }
  if (!log.length) log.push('Photoshop ' + app.version + ' checked ' + files.length + ' files');
  alert(log.join('\n'));
})();
