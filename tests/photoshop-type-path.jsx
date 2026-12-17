// Synthetic inputs created exclusively by tests/type-path-migration.js.
(function () {
  if (app.documents.length) throw Error('Close other documents before the test');
  var root = Folder.selectDialog('选择 路径文字连续编辑 合成稿测试目录');
  if (!root) return;
  var again = new Folder(root.fullName + '/edited').exists;
  var input = new Folder(root.fullName + (again ? '/edited' : '/initial'));
  var output = new Folder(root.fullName + (again ? '/returned' : '/adobe'));
  if (!input.exists || output.exists || !output.create()) throw Error('Require fresh image test directory');
  var d = null,
    prev = app.displayDialogs,
    log = [];
  function finish() {
    if (d && app.documents.length && app.activeDocument.id === d.id) d.close(SaveOptions.DONOTSAVECHANGES);
    d = null;
  }
  function save(name, options) {
    var f = new File(output.fullName + '/' + name);
    if (f.exists) throw Error('Output exists');
    try {
      options.embedColorProfile = !!d.colorProfileName;
    } catch (noProfile) {
      options.embedColorProfile = false;
    }
    d.saveAs(f, options, true, Extension.LOWERCASE);
    return f;
  }
  function psd(name) {
    var o = new PhotoshopSaveOptions();
    o.layers = true;
    o.alphaChannels = true;
    o.spotColors = true;
    save(name + '.psd', o);
  }

  var files = input.getFiles(function (f) {
    return f instanceof File && /^path-\d+\.psd$/.test(f.name);
  });
  if (files.length !== 11) throw Error('Require 11 path samples');
  try {
    app.displayDialogs = DialogModes.NO;
    for (var i = 0; i < files.length; i++) {
      try {
        d = app.open(files[i]);
        var key = files[i].name.split('.')[0];
        var l = d.layers[0];
        if (l.kind !== LayerKind.TEXT || l.textItem.contents !== (again ? 'Arc in motion S' : 'Arc in motion'))
          throw Error('Unexpected path type');
        var expected = l.textItem.contents + ' P';
        l.textItem.contents = expected;
        psd(key);
        finish();
        d = app.open(new File(output.fullName + '/' + key + '.psd'));
        if (d.layers[0].textItem.contents !== expected) throw Error('Changed text was lost');
        d.layers[0].textItem.contents = expected + '!';
        finish();
      } catch (e) {
        log.push(files[i].name + ' ' + e.message + ' @' + e.line);
      } finally {
        finish();
      }
    }
  } finally {
    app.displayDialogs = prev;
  }
  if (!log.length) log.push('Photoshop ' + app.version + ' checked ' + files.length + ' paths');
  alert(log.join('\n'));
})();
