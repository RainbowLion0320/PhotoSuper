// Recompute the masks only on synthetic files from tests/ellipse-native.js.
// Keep PhotoSuper's original Alpha channels beside Adobe's for comparison.
(function () {
  if (app.documents.length) throw Error('Close open documents before the test.');
  var root = Folder.selectDialog('选择 tests/ellipse-native.js 的测试目录');
  if (!root) return;
  var from = new Folder(root.fullName + '/input');
  var to = new Folder(root.fullName + '/returned');
  if (!from.exists || !new File(from.fullName + '/cases.json').exists || to.exists)
    throw Error('Check the source and destination directories.');
  var files = from.getFiles(function (f) {
    return f instanceof File && /^edge-ellipse-(rgb|grayscale|lab|cmyk)(8|16|32)\.(psb|psd)$/.test(f.name);
  });
  if (files.length !== 10 || !to.create()) throw Error('Expected ten synthetic documents.');
  var prev = app.displayDialogs, log = ['Photoshop ' + app.version];
  var tests = [
    ['Tiny', 8, 9, 2, 3, true],
    ['Smooth', 14, 43, 153, 80, true],
    ['Odd', 197, 26, 76, 37, true],
    ['Hard', 101, 2, 228, 242, false],
    ['Narrow', 5, 196, 335, 33, true],
    ['Clip', -27, 41, 72, 113, true]
  ];
  var id = charIDToTypeID;
  function select(d, row) {
    d.activeChannels = d.componentChannels;
    var desc = new ActionDescriptor(), ref = new ActionReference(), bounds = new ActionDescriptor();
    ref.putProperty(id('Chnl'), id('fsel'));
    desc.putReference(id('null'), ref);
    bounds.putUnitDouble(id('Left'), id('#Pxl'), row[1]);
    bounds.putUnitDouble(id('Top '), id('#Pxl'), row[2]);
    bounds.putUnitDouble(id('Rght'), id('#Pxl'), row[1] + row[3]);
    bounds.putUnitDouble(id('Btom'), id('#Pxl'), row[2] + row[4]);
    desc.putObject(id('T   '), id('Elps'), bounds);
    desc.putBoolean(id('AntA'), row[5]);
    executeAction(id('setd'), desc, DialogModes.NO);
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
        if (d.layers.length !== 8 || d.layers[0].name !== 'Swatch' ||
            d.channels.length !== d.componentChannels.length + tests.length ||
            d.width.as('px') !== 362 || d.height.as('px') !== 249)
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
