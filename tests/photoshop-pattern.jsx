// Run on a new directory created by tests/pattern-depth.js only.
(function () {
  if (app.documents.length) throw Error('Close other documents before testing');
  var root = Folder.selectDialog('选择 pattern-depth.js 生成的测试目录');
  if (!root) return;
  var from = new Folder(root.fullName + '/input'),
    to = new Folder(root.fullName + '/returned');
  if (!new File(from.fullName + '/cases.json').exists || to.exists || !to.create()) throw Error('Check output folder');
  var files = from.getFiles(function (f) {
    return f instanceof File && /\.(psd|psb)$/i.test(f.name);
  });
  var s = stringIDToTypeID,
    log = ['Photoshop ' + app.version],
    prev = app.displayDialogs;
  var edits = [
    [-34, 82, -7, 3],
    [45, 63, 6, 9],
    [0, 175, 4, 5],
    [-29, 150, 17, 9]
  ];
  function readCurrent() {
    var r = new ActionReference();
    r.putEnumerated(s('layer'), s('ordinal'), s('targetEnum'));
    return executeActionGet(r);
  }
  function shiftFill(a, pc, x, y) {
    var layer = s('contentLayer'),
      ref = new ActionReference();
    ref.putEnumerated(layer, s('ordinal'), s('targetEnum'));
    var cmd = new ActionDescriptor();
    cmd.putReference(s('null'), ref);
    var fill = readCurrent().getList(s('adjustment')).getObjectValue(0);
    fill.putUnitDouble(s('angle'), s('angleUnit'), a);
    fill.putUnitDouble(s('scale'), s('percentUnit'), pc);
    var phase = new ActionDescriptor();
    phase.putDouble(s('horizontal'), x);
    phase.putDouble(s('vertical'), y);
    fill.putObject(s('phase'), s('paint'), phase);
    cmd.putObject(s('to'), s('patternLayer'), fill);
    executeAction(s('set'), cmd, DialogModes.NO);
  }
  function keep(doc, file) {
    if (file.exists) throw Error('Output exists');
    var options = new PhotoshopSaveOptions();
    options.layers = true;
    doc.saveAs(file, options, true, Extension.LOWERCASE);
  }
  var d = null,
    count = 0;
  function done() {
    if (d && app.documents.length && app.activeDocument.id === d.id) d.close(SaveOptions.DONOTSAVECHANGES);
    d = null;
  }
  try {
    app.displayDialogs = DialogModes.NO;
    for (var i = 0; i < files.length; i++) {
      if (app.documents.length) throw Error('Unexpected open document');
      var f = files[i],
        m = /^((?:noise|cut|hdr)(?:8|16|32)-to-(?:8|16|32)-([0-3]))\.ps[db]$/.exec(f.name);
      if (!m) throw Error('Unexpected input');
      try {
        var after = new File(to.fullName + '/' + m[1] + '-after.psd');
        d = app.open(f);
        d.activeLayer = d.layers.getByName('Weave');
        keep(d, new File(to.fullName + '/' + m[1] + '-before.psd'));
        var values = edits[Number(m[2])];
        shiftFill(values[0], values[1], values[2], values[3]);
        keep(d, after);
        done();
        var reads = [after, new File(root.fullName + '/expected/' + f.name)];
        for (var j = 0; j < reads.length; j++) {
          d = app.open(reads[j]);
          d.activeLayer = d.layers.getByName('Weave');
          var fill = readCurrent().getList(s('adjustment')).getObjectValue(0);
          var phase = fill.getObjectValue(s('phase'));
          var angle = fill.hasKey(s('angle')) ? fill.getUnitDoubleValue(s('angle')) : 0;
          if (
            Math.abs(angle - values[0]) > 0.0001 ||
            Math.abs(fill.getUnitDoubleValue(s('scale')) - values[1]) > 0.0001 ||
            phase.getDouble(s('horizontal')) !== values[2] ||
            phase.getDouble(s('vertical')) !== values[3]
          )
            throw Error('Changed settings on reopen');
          if (j) keep(d, new File(to.fullName + '/' + m[1] + '-app.psd'));
          done();
        }
        count++;
      } catch (e) {
        log.push(f.name + ' ERROR ' + e.message + '@' + e.line);
      } finally {
        done();
      }
    }
    log.push('Reopened ' + count + '/' + files.length);
  } finally {
    app.displayDialogs = prev;
  }
  alert(log.join('\n'));
})();
