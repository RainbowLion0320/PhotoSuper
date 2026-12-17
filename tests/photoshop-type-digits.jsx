// Run only on the generated controls in a fresh directory. Run twice.
(function () {
  if (app.documents.length) throw Error('Close other documents first.');
  var root = Folder.selectDialog('选择数字字形测试目录');
  if (!root) return;
  var second = new Folder(root.fullName + '/edited').exists;
  function folder(name, create) {
    var f = new Folder(root.fullName + '/' + name);
    if (create ? f.exists || !f.create() : !f.exists) throw Error('Check folder ' + name);
    return f;
  }
  var input = folder(second ? 'edited' : 'initial', false),
    host = folder(second ? 'recomposed' : 'authored', true),
    target = folder(second ? 'returned' : 'reference', true);
  var log = [],
    d = null,
    prev = app.displayDialogs;
  var pairs = [
    ['0123456789', '9637418520'],
    ['2026-04-18', '2028-04-16'],
    ['Price $38.83', 'Price $83.38'],
    ['03:37:42', '07:32:43'],
    ['12399.00', '12899.00'],
    ['SALE 12.50', 'SALE 15.20']
  ];
  var differentLengths = [
    ['Price $38.83', 'Price $338.83'],
    ['1,100.11', '100.11'],
    ['25%', '225%'],
    ['2026-04-18', '2026-4-8']
  ];
  function datum(f, name) {
    return new File(f.fullName + '/' + name);
  }
  function load(dir, name) {
    var f = datum(dir, name);
    if (!f.exists || d || app.documents.length) throw Error('Check ' + name);
    d = app.open(f);
    if (d.layers.length !== 97) throw Error('Unexpected layer count');
  }
  function finish() {
    if (d && app.documents.length === 1 && app.activeDocument.id === d.id) d.close(SaveOptions.DONOTSAVECHANGES);
    d = null;
  }
  function keep(dir, name) {
    var f = datum(dir, name),
      o = new PhotoshopSaveOptions();
    if (f.exists || !d || d.id !== app.activeDocument.id) throw Error('Unsafe copy');
    o.layers = true;
    d.saveAs(f, o, true, Extension.LOWERCASE);
  }
  function change(pass) {
    var n = 0;
    for (var i = 0; i < d.layers.length; i++) {
      var l = d.layers[i];
      if (l.kind !== LayerKind.TEXT) continue;
      if (!/^Figure1[0-9][0-9]$/.test(l.name)) throw Error('Unexpected layer ' + l.name);
      var k = Number(l.name.slice(6)) - 100;
      var pair =
        k < 64
          ? pairs[(Math.floor(k / 8) + 2 * (k % 8)) % pairs.length]
          : differentLengths[(Math.floor((k - 64) / 4) + (k % 4)) % 4];
      var stages = ['Test', pair[0], pair[1], pair[1] + '!', pair[1] + '?'];
      if (l.textItem.contents !== stages[pass]) throw Error(l.name + ' lost content');
      d.activeLayer = l;
      l.textItem.contents = stages[pass + 1];
      if (l.textItem.contents !== stages[pass + 1]) throw Error(l.name + ' could not edit');
      n++;
    }
    if (n !== 96) throw Error('Missing text');
    log.push('Pass ' + pass + ' edited ' + n);
  }
  try {
    app.displayDialogs = DialogModes.NO;
    for (var i = 0; i < 2; i++) {
      var name = i ? 'digits-16.psd' : 'digits-8.psd';
      load(input, name);
      if (second) {
        var l = d.layers[0],
          v = l.visible;
        l.visible = !v;
        l.visible = v;
      } else change(0);
      keep(host, name);
      change(second ? 2 : 1);
      keep(target, name);
      finish();
      if (second) {
        load(target, name);
        change(3);
        finish();
      }
    }
  } finally {
    try {
      finish();
    } finally {
      app.displayDialogs = prev;
    }
  }
  alert(log.join('\n'));
})();
