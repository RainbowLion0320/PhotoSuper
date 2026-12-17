// Recompute the masks only on synthetic files from tests/similar-native.js.
// Keep PhotoSuper's original Alpha channels beside Adobe's for comparison.
(function () {
  if (app.documents.length) throw Error('Close open documents before the test.');
  var root = Folder.selectDialog('选择 tests/similar-native.js 的测试目录');
  if (!root) return;
  var from = new Folder(root.fullName + '/input');
  var to = new Folder(root.fullName + '/returned');
  if (!from.exists || !new File(from.fullName + '/cases.json').exists || to.exists)
    throw Error('Check the source and destination directories.');
  var files = from.getFiles(function (f) {
    return f instanceof File && /^edge-similar-(rgb|grayscale|lab|cmyk)(8|16|32)\.(psb|psd)$/.test(f.name);
  });
  if (files.length !== 10 || !to.create()) throw Error('Expected ten synthetic swatches.');
  var prev = app.displayDialogs, log = ['Photoshop ' + app.version];
  var tests = [
    ['Near', false, 0, false, 12, 13, 10, 13],
    ['Edge', true, 0, true, 12, 13, 21, 18],
    ['Global', false, 32, false, 97, 94, 44, 23],
    ['Band', true, 24, true, 72, 88, 71, 29],
    ['Wide', false, 103, true, 11, 35, 10, 10],
    ['Islands', true, 9, false, 131, 87, 101, 52],
    ['Clear', false, 38, true, 2, 214, 5, 5],
    ['Feather', false, 25, false],
    ['Soft', true, 32, true],
    ['Deciles', false, 0, false, 2, 156, 85, 53],
    ['Edges', false, 40, true, 12, 162, 66, 21],
    ['Grow', true, 0, false, 12, 13, 10, 13]
  ];
  var id = charIDToTypeID;
  function select(d, row) {
    d.activeChannels = d.componentChannels;
    if (row.length === 4) d.selection.load(d.channels.getByName('Seed'), SelectionType.REPLACE);
    else {
      var desc = new ActionDescriptor(), ref = new ActionReference(), rect = new ActionDescriptor();
      ref.putProperty(id('Chnl'), id('fsel'));
      desc.putReference(id('null'), ref);
      rect.putUnitDouble(id('Left'), id('#Pxl'), row[4]);
      rect.putUnitDouble(id('Top '), id('#Pxl'), row[5]);
      rect.putUnitDouble(id('Rght'), id('#Pxl'), row[4] + row[6]);
      rect.putUnitDouble(id('Btom'), id('#Pxl'), row[5] + row[7]);
      desc.putObject(id('T   '), id('Rctn'), rect);
      executeAction(id('setd'), desc, DialogModes.NO);
    }
    if (row[1]) d.selection.grow(row[2], row[3]);
    else d.selection.similar(row[2], row[3]);
    var channel = d.channels.add();
    channel.name = 'PS_' + row[0];
    d.selection.store(channel, SelectionType.REPLACE);
    d.selection.deselect();
    d.activeChannels = d.componentChannels;
  }
  try {
    app.displayDialogs = DialogModes.NO;
    for (var i = 0; i < files.length; i++) {
      if (app.documents.length) throw Error('Photoshop is busy.');
      var f = files[i], d = null;
      try {
        d = app.open(f);
        if (d.layers.length !== 2 || d.layers[0].name !== 'Canvas' ||
            d.channels.length !== d.componentChannels.length + 14 ||
            d.width.as('px') !== 337 || d.height.as('px') !== 233)
          throw Error('Unexpected test image.');
        d.activeLayer = d.layers[0];
        for (var j = 0; j < tests.length; j++) select(d, tests[j]);
        var opts = new PhotoshopSaveOptions();
        opts.layers = true;
        opts.alphaChannels = true;
        opts.embedColorProfile = true;
        var out = new File(to.fullName + '/' + f.name.replace(/\.psb$/, '.psd'));
        if (out.exists || app.documents.length !== 1 || app.activeDocument.id !== d.id)
          throw Error('Unexpected file or document.');
        d.saveAs(out, opts, true, Extension.LOWERCASE);
        log.push(f.name + ' ' + (d.channels.length - d.componentChannels.length));
      } finally {
        if (d && app.documents.length === 1 && app.activeDocument.id === d.id)
          d.close(SaveOptions.DONOTSAVECHANGES);
      }
    }
  } finally {
    app.displayDialogs = prev;
  }
  alert(log.join('\n'));
})();
