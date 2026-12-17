// Photoshop-only test. Use an empty folder to generate nine native PSD/PSB files and
// expected images. Select it again after running tests/source-migration.js to return them.
(function () {
  if (app.documents.length) throw Error('Please close other documents before running this synthetic test.');
  var base = Folder.selectDialog('选择空测试文件夹生成原稿，或选择已生成 edited 的同一文件夹验证回存');
  if (!base) return;
  var log = ['Photoshop ' + app.version],
    d = null,
    prev = app.displayDialogs,
    folder;
  var s = stringIDToTypeID,
    c = charIDToTypeID;
  function keep(name) {
    var opts = new PhotoshopSaveOptions();
    opts.layers = true;
    opts.alphaChannels = true;
    opts.spotColors = true;
    d.saveAs(dest(name + '.psd'), opts, true, Extension.LOWERCASE);
  }
  function readCurrent() {
    var r = new ActionReference();
    r.putEnumerated(s('layer'), s('ordinal'), s('targetEnum'));
    return executeActionGet(r);
  }
  function writeText(name, raw) {
    var f = dest(name);
    f.encoding = 'UTF8';
    if (!f.open('w')) throw Error('write');
    f.write(raw);
    f.close();
  }
  function descJson(desc) {
    var cmd = new ActionDescriptor();
    cmd.putObject(s('object'), s('object'), desc);
    return executeAction(s('convertJSONdescriptor'), cmd, DialogModes.NO).getString(s('json'));
  }

  function dest(name) {
    var target = new File(folder.fullName + '/' + name);
    if (target.exists) throw Error('file exists: ' + name);
    return target;
  }
  function sample(name) {
    if (app.documents.length) throw Error('busy');
    var input = new File(base.fullName + '/' + name);
    if (!input.exists) throw Error('missing ' + name);
    d = app.open(input);
    return d;
  }
  function finish() {
    if (d && app.documents.length && app.activeDocument.id === d.id) d.close(SaveOptions.DONOTSAVECHANGES);
    d = null;
  }
  function exists(key) {
    return new Folder(base.fullName + '/' + key).exists;
  }
  function stage(key) {
    if (exists(key)) throw Error('folder exists: ' + key);
    folder = new Folder(base.fullName + '/' + key);
    if (!folder.create()) throw Error('cannot create ' + key);
    log.push(key);
  }
  function px(n) {
    return new UnitValue(n, 'px');
  }
  function color(hex) {
    var a = new SolidColor();
    a.rgb.hexValue = hex;
    return a;
  }
  function area(x, y, w, h) {
    d.selection.select([
      [x, y],
      [x + w, y],
      [x + w, y + h],
      [x, y + h]
    ]);
  }
  function fillRect(hex, x, y, w, h, opacity) {
    area(x, y, w, h);
    d.selection.fill(color(hex), ColorBlendMode.NORMAL, opacity || 100, false);
    d.selection.deselect();
  }
  function paint(g, name, hex, x, y, w, h, p) {
    var l = g.artLayers.add();
    l.name = name;
    d.activeLayer = l;
    fillRect(hex, x, y, w, h, p);
    return l;
  }
  function stringLayer(g, name, text, font, size, x, y, hex, boxwidth, boxheight) {
    var l = g.artLayers.add();
    l.kind = LayerKind.TEXT;
    var t = l.textItem;
    if (boxwidth) {
      t.kind = TextType.PARAGRAPHTEXT;
      t.width = px(boxwidth);
      t.height = px(boxheight);
    }
    t.position = [px(x), px(y)];
    t.contents = text;
    t.font = font;
    t.size = new UnitValue((size * 72) / d.resolution, 'pt');
    t.color = color(hex);
    t.antiAliasMethod = AntiAlias.SHARP;
    l.name = name;
    return l;
  }
  function addMask(x, y, w, h) {
    area(x, y, w, h);
    var a = new ActionDescriptor();
    a.putClass(c('Nw  '), c('Chnl'));
    var r = new ActionReference();
    r.putEnumerated(c('Chnl'), c('Chnl'), c('Msk '));
    a.putReference(c('At  '), r);
    a.putEnumerated(c('Usng'), c('UsrM'), c('RvlS'));
    executeAction(c('Mk  '), a, DialogModes.NO);
    d.selection.deselect();
  }
  function psb(name) {
    var command = new ActionDescriptor(),
      large = new ActionDescriptor();
    large.putBoolean(s('maximizeCompatibility'), true);
    command.putObject(s('as'), s('largeDocumentFormat'), large);
    command.putPath(s('in'), dest(name + '.psb'));
    command.putBoolean(s('copy'), true);
    command.putBoolean(s('lowerCase'), true);
    executeAction(s('save'), command, DialogModes.NO);
  }
  function make(name, ppi, mode, bpc) {
    if (app.documents.length) throw Error('busy');
    d = app.documents.add(px(558), px(356), ppi, name, mode, DocumentFill.TRANSPARENT, 1, bpc);
    if (d.bitsPerChannel != bpc) throw Error('incorrect depth ' + d.bitsPerChannel + ' vs ' + bpc);
    d.activeLayer.name = 'Canvas';
    fillRect('1C3049', 0, 0, 558, 356);
    var cards = d.layerSets.add();
    cards.name = 'Panel 纸卡';
    var tile = paint(cards, 'Tile', 'E78B54', 318, 36, 206, 279, 100);
    d.activeLayer = tile;
    addMask(326, 44, 195, 253);
    var clip = paint(cards, 'Cut', '617696', 300, 171, 237, 175, 76);
    clip.grouped = true;
    var soft = paint(cards, 'Light', 'B4E2CE', 366, 20, 95, 234, 55);
    soft.opacity = 71.5;
    soft.fillOpacity = 82.5;
    if (bpc != BitsPerChannelType.THIRTYTWO) soft.blendMode = BlendMode.SCREEN;
    else soft.blendMode = BlendMode.MULTIPLY;
    var body = d.layerSets.add();
    body.name = 'Labels';
    var title = stringLayer(body, 'Heading', 'Nord 26', 'Arial-BoldMT', 48, 31, 86, 'E8FCF6');
    var copy = stringLayer(
      body,
      'Body',
      'First edition.\rAtlas studio.',
      'ArialMT',
      24,
      32,
      132,
      'EAAD87',
      241,
      103
    );
    copy.textItem.tracking = 28;
    var note = stringLayer(body, 'Note', 'Field notes', 'TimesNewRomanPS-ItalicMT', 30, 30, 300, 'C6D9FD');
    note.rotate(-7, AnchorPosition.MIDDLELEFT);
    d.activeLayer = paint(d, 'Embedded sample', '79DEC7', 367, 201, 82, 44);
    executeAction(s('newPlacedLayer'), undefined, DialogModes.NO);
    d.activeLayer.name = 'Seal';
    var v = d.activeLayer.duplicate();
    v.name = 'Seal copy';
    v.translate(px(25), px(21));
    d.activeLayer = title;
  }

  function generate() {
    stage('source');

    var prior = app.preferences.rulerUnits;
    try {
      app.preferences.rulerUnits = Units.PIXELS;
      var list = [
        ['RGB', 8, 72],
        ['RGB', 16, 300],
        ['CMYK', 8, 300],
        ['CMYK', 16, 72],
        ['GRAYSCALE', 8, 72],
        ['GRAYSCALE', 16, 300],
        ['LAB', 8, 300],
        ['LAB', 16, 72],
        ['RGB', 32, 72]
      ];
      for (var i = 0; i < list.length; i++) {
        var mode = list[i][0],
          depth = list[i][1],
          ppi = list[i][2],
          name = mode + depth + '-' + ppi;
        try {
          var requested = BitsPerChannelType.EIGHT;
          if (depth === 16) requested = BitsPerChannelType.SIXTEEN;
          if (depth === 32) requested = BitsPerChannelType.THIRTYTWO;
          make(name, ppi, NewDocumentMode[mode], requested);
          if (d.bitsPerChannel != requested) throw Error('wrong depth ' + d.bitsPerChannel);
          if (depth === 16) psb(name);
          else keep(name);
          log.push(name + ' OK');
        } catch (e) {
          log.push(name + ' ' + e.message + ' line' + e.line);
        } finally {
          finish();
        }
      }
    } finally {
      app.preferences.rulerUnits = prior;
    }
  }
  var names = [
      'RGB8-72.psd',
      'RGB16-300.psb',
      'CMYK8-300.psd',
      'CMYK16-72.psb',
      'GRAYSCALE8-72.psd',
      'GRAYSCALE16-300.psb',
      'LAB8-300.psd',
      'LAB16-72.psb',
      'RGB32-72.psd'
    ];
  function expected() {
    stage('expected');
    function find(g, n) {
      for (var k = 0; k < g.layers.length; k++) if (g.layers[k].name === n) return g.layers[k];
      throw Error(n + ' missing');
    }
    function setName(g, n, t) {
      var obj = find(g, n);
      d.activeLayer = obj;
      obj.textItem.contents = t;
      obj.name = n;
    }
    var prior = app.preferences.rulerUnits;
    try {
      app.preferences.rulerUnits = Units.PIXELS;
      for (var i = 0; i < names.length; i++) {
        var name = names[i];
        try {
          sample('source/' + name);
          var labels = find(d, 'Labels');
          setName(labels, 'Heading', 'Nord 27');
          setName(labels, 'Body', 'First edition.\rStudio 27.');
          setName(labels, 'Note', 'Local notes');
          var mark = find(d, 'Seal copy');
          d.activeLayer = mark;
          mark.translate(
            new UnitValue(399 - mark.bounds[0].as('px'), 'px'),
            new UnitValue(232 - mark.bounds[1].as('px'), 'px')
          );
          find(find(d, 'Panel 纸卡'), 'Light').name = 'Screen 映照';
          keep(name.split('.')[0]);
          log.push(name + ' OK');
        } catch (e) {
          log.push(name + ' ' + e.message);
        } finally {
          finish();
        }
      }
    } finally {
      app.preferences.rulerUnits = prior;
    }
  }
  function verify(key) {
    stage(key + '-return');
    var evidence = [];
    function existing(g, n) {
      for (var k = 0; k < g.layers.length; k++) if (g.layers[k].name === n) return g.layers[k];
      throw Error(n + ' missing');
    }
    for (var i = 0; i < names.length; i++) {
      var name = names[i];
      try {
        sample(key + '/' + name);
        var labels = existing(d, 'Labels'),
          panel = existing(d, 'Panel 纸卡');
        if (!existing(panel, 'Cut').grouped) throw Error('clip missing');
        var title = existing(labels, 'Heading'),
          body = existing(labels, 'Body'),
          note = existing(labels, 'Note');
        if (
          title.textItem.contents !== 'Nord 27' ||
          body.textItem.contents !== 'First edition.\rStudio 27.' ||
          note.textItem.contents !== 'Local notes'
        )
          throw Error(
            'text ' + title.textItem.contents + ' ' + body.textItem.contents + ' ' + note.textItem.contents
          );
        d.activeLayer = existing(panel, 'Tile');
        if (!readCurrent().getBoolean(s('hasUserMask'))) throw Error('mask');
        var f = existing(d, 'Seal'),
          g = existing(d, 'Seal copy');
        if (f.kind !== LayerKind.SMARTOBJECT || g.kind !== LayerKind.SMARTOBJECT) throw Error('smart');
        var t = title.textItem,
          b = body.textItem;
        log.push(name + ' ' + d.bitsPerChannel + ' ' + t.color.rgb.hexValue + ' ' + t.size.as('pt') + 'pt');
        d.activeLayer = f;
        var so1 = descJson(readCurrent().getObjectValue(s('smartObject')));
        d.activeLayer = g;
        var so2 = descJson(readCurrent().getObjectValue(s('smartObject')));
        evidence.push('{"name":"' + name + '","a":' + so1 + ',"b":' + so2 + '}');
        keep(name.split('.')[0]);
        d.activeLayer = body;
        body.textItem.contents = 'Adobe edits\rStage 2.';
        keep(name.split('.')[0] + '-native');
      } catch (e) {
        log.push(name + ' ERROR ' + e.message + '@' + e.line);
      } finally {
        finish();
      }
    }
    writeText('assets.json', '[' + evidence.join(',') + ']');
  }
  function verifyDisplay() {
    stage('display-return');
    var docs = ['coverage.psd'];
    var types = ['vectorsoft', 'dual-fx', 'fxsoftgroup', 'fx'];
    var modes = ['8.psd', '16.psb', '32.psd'];
    for (var i = 0; i < types.length; i++) {
      for (var j = 0; j < modes.length; j++) {
        var suffix = types[i] + '-' + modes[j];
        docs.push('orig-' + suffix, 'mod-' + suffix);
      }
    }
    for (var k = 0; k < docs.length; k++) {
      try {
        sample('display/' + docs[k]);
        keep(docs[k].split('.')[0]);
      } catch (e) {
        log.push(docs[k] + ' ERROR ' + e.message + '@' + e.line);
      } finally {
        finish();
      }
    }
    log.push('Finished mask and style reopens.');
  }
  function verifyRegions() {
    stage('regions-return');
    var kinds = ['paint', 'channel', 'mask'];
    for (var i = 0; i < names.length; i++) {
      for (var j = 0; j < kinds.length; j++) {
        var name = kinds[j] + '-' + names[i];
        try {
          sample('regions/' + name);
          var panel = d.layerSets.getByName('Panel 纸卡');
          d.activeLayer = panel.artLayers.getByName('Tile');
          if (!readCurrent().getBoolean(s('hasUserMask'))) throw Error('mask missing');
          if (!panel.artLayers.getByName('Cut').grouped) throw Error('clip missing');
          keep(name.split('.')[0]);
          d.activeLayer.opacity = 82;
          if (Math.abs(d.activeLayer.opacity - 82) > 0.5) throw Error('edit failed');
        } catch (e) {
          log.push(name + ' ERROR ' + e.message + '@' + e.line);
        } finally {
          finish();
        }
      }
    }
    log.push('Finished region reopens.');
  }
  try {
    app.displayDialogs = DialogModes.NO;
    if (!exists('source')) {
      if (base.getFiles().length) throw Error('Please select an empty test folder.');
      generate();
      expected();
    } else {
      if (!exists('edited') && !exists('browser') && !exists('regions') && !exists('display'))
        throw Error('Please use tests/source-migration.js before re-opening.');
      if (exists('edited') && !exists('edited-return')) verify('edited');
      if (exists('browser') && !exists('browser-return')) verify('browser');
      if (exists('regions') && !exists('regions-return')) verifyRegions();
      if (exists('display') && !exists('display-return')) verifyDisplay();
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
