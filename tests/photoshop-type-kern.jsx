// Synthetic controls from type-kern.js only. Run for the initial and changed sets.
(function () {
  if (app.documents.length) throw Error('Close other documents first.');
  var root = Folder.selectDialog('选择字偶距测试目录');
  if (!root) return;
  var second = new Folder(root.fullName + '/changed').exists;
  function folder(name, create) {
    var f = new Folder(root.fullName + '/' + name);
    if (create ? f.exists || !f.create() : !f.exists) throw Error('Check ' + name);
    return f;
  }
  var input = folder(second ? 'changed' : 'initial', false),
    output = folder(second ? 'returned' : 'recomposed', true);
  var reference = second ? null : folder('reference', true),
    edited = second ? folder('edited', true) : null;
  var prev = app.displayDialogs,
    d = null,
    sid = stringIDToTypeID,
    log = [],
    records = [];
  function file(parent, name) {
    return new File(parent.fullName + '/' + name);
  }
  var table = file(input, 'pairs.txt');
  if (!table.open('r')) throw Error('Missing pairs');
  var tests = table.read().replace(/\r/g, '').split('\n');
  table.close();
  if (tests.length !== 16) throw Error('Expected 16 controls');
  function owned() {
    if (!d || app.documents.length !== 1 || app.activeDocument.id !== d.id) throw Error('Unexpected active document');
    return d;
  }
  function load(f) {
    if (!f.exists || d || app.documents.length) throw Error('Check ' + f.name);
    d = app.open(f);
    if (d.layers.length !== 17) throw Error('Check layers');
  }
  function finish() {
    if (d) {
      owned().close(SaveOptions.DONOTSAVECHANGES);
      d = null;
    }
  }
  function keep(parent, name) {
    var target = file(parent, name),
      o = new PhotoshopSaveOptions();
    if (target.exists) throw Error('Use a fresh directory');
    o.layers = true;
    owned().saveAs(target, o, true, Extension.LOWERCASE);
    return target;
  }
  function setValue(l, id, value) {
    d.activeLayer = l;
    var r = new ActionReference();
    r.putEnumerated(sid('textLayer'), sid('ordinal'), sid('targetEnum'));
    var s = new ActionDescriptor(),
      o = new ActionDescriptor();
    s.putReference(sid('null'), r);
    if (id === 'antiAlias') o.putEnumerated(sid('antiAlias'), sid('antiAliasType'), sid(value));
    else if (id === 'textKey') o.putString(sid('textKey'), value);
    else if (id === 'pairs') {
      var rows = new ActionList();
      for (var i = 0; i < value.length; i++) {
        var x = value[i],
          row = new ActionDescriptor();
        row.putInteger(sid('from'), x[0]);
        row.putInteger(sid('to'), x[2] || x[0] + 1);
        row.putInteger(sid('kerning'), x[1]);
        rows.putObject(sid('kerningRange'), row);
      }
      o.putList(sid('kerningRange'), rows);
    }
    s.putObject(sid('to'), sid('textLayer'), o);
    executeAction(sid('set'), s, DialogModes.NO);
  }
  function pairs(l) {
    d.activeLayer = l;
    var r = new ActionReference();
    r.putEnumerated(sid('textLayer'), sid('ordinal'), sid('targetEnum'));
    var k = executeActionGet(r).getObjectValue(sid('textKey')).getList(sid('kerningRange')),
      p = [];
    for (var j = 0; j < k.count; j++) {
      var q = k.getObjectValue(j);
      p.push(q.getInteger(sid('from')) + '=' + q.getInteger(sid('kerning')));
    }
    return p.join(',');
  }
  function ranges(value) {
    var items = value === '-' ? [] : value.split(','),
      rows = [];
    for (var i = 0; i < items.length; i++) {
      if (!/^\d+=-?\d+$/.test(items[i])) throw Error('Invalid pair');
      var data = items[i].split('='),
        x = Number(data[0]),
        v = Number(data[1]),
        last = rows[rows.length - 1];
      if (last && last[2] === x && last[1] === v) last[2]++;
      else rows.push([x, v, x + 1]);
    }
    // A setter invalidates the pair immediately to its left. Apply
    // adjacent ranges from right to left, then read every pair back.
    return rows.reverse();
  }
  function inspect(step, depth) {
    for (var i = 0; i < 16; i++) {
      var l = owned().artLayers.getByName('K' + (100 + i));
      if (l.kind !== LayerKind.TEXT) throw Error('Missing type');
      var value = pairs(l) || '-';
      records.push([depth, step, l.name, value].join('\t'));
      if (value !== tests[i]) log.push(depth + ' ' + step + ' ' + l.name + ' ' + value + ' vs ' + tests[i]);
    }
  }
  function recompose(create) {
    for (var i = 0; i < 16; i++) {
      var l = owned().artLayers.getByName('K' + (100 + i));
      if (create && tests[i] !== '-') setValue(l, 'pairs', ranges(tests[i]));
      d.activeLayer = l;
      var r = new ActionReference();
      r.putEnumerated(sid('textLayer'), sid('ordinal'), sid('targetEnum'));
      var a = typeIDToStringID(
        executeActionGet(r).getObjectValue(sid('textKey')).getEnumerationValue(sid('antiAlias'))
      );
      setValue(l, 'antiAlias', a === 'antiAliasSharp' ? 'antiAliasSmooth' : 'antiAliasSharp');
      setValue(l, 'antiAlias', a);
    }
  }
  function update() {
    for (var i = 0; i < 16; i++) {
      var l = owned().artLayers.getByName('K' + (100 + i));
      var value = l.textItem.contents + '!';
      setValue(l, 'textKey', value);
      if (tests[i] !== '-') setValue(l, 'pairs', ranges(tests[i]));
      if (l.textItem.contents !== value) throw Error('Cannot edit ' + l.name);
    }
  }
  try {
    app.displayDialogs = DialogModes.NO;
    for (var n = 0; n < 2; n++) {
      var depth = n ? 16 : 8,
        name = 'pairs-' + depth + '.psd';
      load(file(input, name));
      inspect('open', depth);
      recompose(false);
      inspect('recompose', depth);
      var saved = keep(output, name);
      finish();
      load(saved);
      inspect('reopen', depth);
      if (second) {
        update();
        inspect('edited', depth);
        keep(edited, name);
        finish();
      } else {
        finish();
        load(file(input, 'seed-' + depth + '.psd'));
        recompose(true);
        inspect('reference', depth);
        keep(reference, name);
        finish();
      }
    }
    var data = file(output, 'host.tsv');
    if (!data.open('w')) throw Error('host.tsv');
    data.write(records.join('\n'));
    data.close();
    log.push(records.length + ' records');
  } finally {
    try {
      finish();
    } finally {
      app.displayDialogs = prev;
    }
  }
  alert(log.join('\n'));
})();
