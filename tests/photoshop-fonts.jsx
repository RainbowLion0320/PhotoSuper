// Synthetic font test. First select an empty folder to make a native original.
// After tests/font-native.js, select the same folder to check the edited copies.
(function () {
  if (app.documents.length) throw Error('Close open documents before running the synthetic font test.');
  var base = Folder.selectDialog('选择空目录生成原生混排文字，或选择已生成 input 的目录复验');
  if (!base) return;
  var prev = app.displayDialogs,
    log = [],
    d = null,
    folder,
    s = stringIDToTypeID,
    c = charIDToTypeID;
  function dest(name) {
    var file = new File(folder.fullName + '/' + name);
    if (file.exists) throw Error('Output exists: ' + name);
    return file;
  }
  function keep(name) {
    var options = new PhotoshopSaveOptions();
    options.layers = true;
    d.saveAs(dest(name + '.psd'), options, true, Extension.LOWERCASE);
  }
  function readCurrent() {
    var r = new ActionReference();
    r.putEnumerated(s('layer'), s('ordinal'), s('targetEnum'));
    return executeActionGet(r);
  }
  function finish() {
    if (d && app.documents.length && app.activeDocument.id === d.id) d.close(SaveOptions.DONOTSAVECHANGES);
    d = null;
  }
  function open(file) {
    if (app.documents.length || !file.exists) throw Error('Cannot safely open ' + file.name);
    d = app.open(file);
  }
  function inspectType() {
    var r = readCurrent(),
      t = r.getObjectValue(s('textKey')),
      st = t.getList(s('textStyleRange'));
    var out = [];
    for (var i = 0; i < st.count; i++) {
      var a = st.getObjectValue(i),
        b = a.getObjectValue(s('textStyle'));
      out.push(
        a.getInteger(s('from')) +
          '-' +
          a.getInteger(s('to')) +
          '|' +
          (b.hasKey(s('fontPostScriptName')) ? b.getString(s('fontPostScriptName')) : '...') +
          ' ' +
          (b.hasKey(s('color')) ? Math.round(b.getObjectValue(s('color')).getDouble(s('red'))) : '...')
      );
    }
    if (out.length !== 4) throw Error('Expected four text ranges: ' + out.join(','));
    return t;
  }
  function writeType(t) {
    var set = new ActionDescriptor(),
      ref = new ActionReference();
    ref.putEnumerated(s('textLayer'), s('ordinal'), s('targetEnum'));
    set.putReference(c('null'), ref);
    set.putObject(s('to'), s('textLayer'), t);
    executeAction(s('set'), set, DialogModes.NO);
  }
  function appendType(t, suffix) {
    t.putString(s('textKey'), t.getString(s('textKey')) + suffix);
    var keys = ['textStyleRange', 'paragraphStyleRange', 'kerningRange'];
    for (var j = 0; j < keys.length; j++)
      if (t.hasKey(s(keys[j]))) {
        var values = t.getList(s(keys[j])),
          dst = new ActionList();
        for (var i = 0; i < values.count; i++) {
          var obj = values.getObjectValue(i);
          if (i === values.count - 1 && obj.hasKey(s('to')))
            obj.putInteger(s('to'), obj.getInteger(s('to')) + suffix.length);
          dst.putObject(values.getObjectType(i), obj);
        }
        t.putList(s(keys[j]), dst);
      }
    writeType(t);
  }
  function rgb(r, g, b) {
    var cc = new SolidColor();
    cc.rgb.red = r;
    cc.rgb.green = g;
    cc.rgb.blue = b;
    return cc;
  }
  function buildControl() {
    d = app.documents.add(
      new UnitValue(760, 'px'),
      new UnitValue(230, 'px'),
      72,
      'Native font control',
      NewDocumentMode.RGB,
      DocumentFill.WHITE
    );
    function style(font, r, g, b) {
      var a = d.artLayers.add();
      a.kind = LayerKind.TEXT;
      var t = a.textItem;
      t.contents = 'English';
      t.position = [new UnitValue(25, 'px'), new UnitValue(99, 'px')];
      t.font = font;
      t.size = new UnitValue(44, 'pt');
      t.color = rgb(r, g, b);
      return readCurrent().getObjectValue(s('textKey'));
    }
    var a = style('ArialMT', 228, 255, 255),
      b = style('MicrosoftYaHei', 228, 255, 255),
      k = style('MicrosoftYaHei', 255, 149, 103);
    d.artLayers[0].remove();
    d.artLayers[0].remove();
    d.activeLayer = d.artLayers[0];
    var st = new ActionList(),
      p = 'Paris 汉字 2026';
    a.putString(s('textKey'), p);
    function put(start, end, src, l, key) {
      var source = src.getList(s(key)),
        v = source.getObjectValue(0);
      v.putInteger(s('from'), start);
      v.putInteger(s('to'), end);
      l.putObject(source.getObjectType(0), v);
    }
    put(0, 6, a, st, 'textStyleRange');
    put(6, 7, b, st, 'textStyleRange');
    put(7, 8, k, st, 'textStyleRange');
    put(8, 14, a, st, 'textStyleRange');
    a.putList(s('textStyleRange'), st);
    var para = new ActionList();
    put(0, 14, a, para, 'paragraphStyleRange');
    a.putList(s('paragraphStyleRange'), para);
    writeType(a);
  }
  try {
    app.displayDialogs = DialogModes.NO;
    var input = new Folder(base.fullName + '/input'),
      first = !input.exists;
    folder = new Folder(base.fullName + (first ? '/control' : '/returned'));
    if (folder.exists || !folder.create()) throw Error('Choose a new target folder');
    if (first) {
      buildControl();
      inspectType();
      keep('before');
      // Control only. Setting TextItem.contents replaces all ranges, even on
      // an Adobe original. Do not use that assignment to test style retention.
      var t = d.activeLayer.textItem;
      t.contents = t.contents + 'B';
      keep('replace-all');
      finish();
      log.push('Created native mixed text control in ' + folder.name);
    } else {
      var hasDesktop = new File(input.fullName + '/desktop.psd').exists;
      var sources = ['core.psd', 'large.psb', 'browser.psd'];
      if (hasDesktop) sources.push('desktop.psd');
      for (var i = 0; i < sources.length; i++) {
        open(new File(input.fullName + '/' + sources[i]));
        if (d.artLayers.getByName('Alpha Bravo Gamma').kind !== LayerKind.TEXT) throw Error('Uneditable mixed type');
        var l = d.artLayers.getByName('Alpine study');
        l.textItem.contents = 'Alpine return';
        l.name = 'Alpine study';
        keep('font-' + i);
        finish();
      }
      var items = ['native', 'core', 'browser'];
      if (hasDesktop) items.push('desktop');
      for (var j = 0; j < items.length; j++) {
        var name = 'glyph-' + items[j];
        open(new File(input.fullName + '/' + name + '.psd'));
        d.activeLayer = d.artLayers[0];
        var text = inspectType();
        appendType(text, 'B');
        inspectType();
        keep(name);
        finish();
      }
      log.push(
        'Photoshop ' + app.version + ' reopened, edited and saved ' + (items.length + sources.length) + ' files'
      );
    }
  } catch (e) {
    log.push('FAILED at ' + e.line + ' ' + e.message);
  } finally {
    try {
      finish();
    } finally {
      app.displayDialogs = prev;
    }
  }
  alert(log.join('\n'));
})();
