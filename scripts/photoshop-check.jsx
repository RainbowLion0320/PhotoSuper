#target photoshop
// PhotoSuper • Photoshop ExtendScript (ES3). Read only. See docs/photoshop.md.
(function () {
    // Some versions of ExtendScript do not include JSON.stringify.
    function stringify(value) {
        if (value === null || typeof value === "undefined") return "null";
        if (typeof value === "number") return isFinite(value) ? String(value) : "null";
        if (typeof value === "boolean") return String(value);
        if (typeof value === "string") {
            return '"' + value.replace(/["\\\x00-\x1f\u2028\u2029]/g, function (c) {
                return "\\u" + ("0000" + c.charCodeAt(0).toString(16)).slice(-4);
            }) + '"';
        }
        var parts = [], i, k;
        if (value instanceof Array) {
            for (i = 0; i < value.length; i++) parts.push(stringify(value[i]));
            return "[" + parts.join(",") + "]";
        }
        for (k in value) {
            if (value.hasOwnProperty(k)) parts.push(stringify(k) + ":" + stringify(value[k]));
        }
        return "{" + parts.join(",") + "}";
    }

    // An unavailable property is distinct from "no mask" or an empty text layer.
    function optional(get) {
        try {
            var value = get();
            if (typeof value !== "undefined") return value;
        } catch (e) {}
        return null;
    }

    function descriptorByID(id) {
        if (id === null) return null;
        return optional(function () {
            var ref = new ActionReference();
            ref.putIdentifier(stringIDToTypeID("layer"), id);
            return executeActionGet(ref);
        });
    }

    function flag(desc, key) {
        return optional(function () {
            var token = stringIDToTypeID(key);
            return desc && desc.hasKey(token) ? desc.getBoolean(token) : null;
        });
    }

    function inspectLayers(layers, parentID, summary) {
        var list = [], i, l, id, group, desc, node;
        for (i = 0; i < layers.length; i++) {
            l = layers[i];
            group = l.typename === "LayerSet";
            id = optional(function () { return l.id; });
            desc = descriptorByID(id);
            summary.layers++;
            if (!desc) summary.unreadableDescriptors++;
            node = {
                id: id, parentID: parentID, index: i, name: l.name,
                kind: group ? "LayerSet" : optional(function () { return String(l.kind); }),
                visible: l.visible, opacity: l.opacity,
                fillOpacity: optional(function () { return l.fillOpacity; }),
                blendMode: String(l.blendMode),
                clipped: optional(function () { return l.grouped; }),
                locked: optional(function () { return l.allLocked; }),
                boundsPx: optional(function () {
                    var b = l.bounds;
                    return [b[0].as("px"), b[1].as("px"), b[2].as("px"), b[3].as("px")];
                }),
                userMask: flag(desc, "hasUserMask"),
                userMaskEnabled: flag(desc, "userMaskEnabled"),
                vectorMask: flag(desc, "hasVectorMask"),
                vectorMaskEnabled: flag(desc, "vectorMaskEnabled"),
                filterMask: flag(desc, "hasFilterMask"),
                layerEffects: optional(function () { return desc.hasKey(stringIDToTypeID("layerEffects")); }),
                smartObject: optional(function () { return desc.hasKey(stringIDToTypeID("smartObject")); }),
                text: null
            };
            if (group) {
                node.children = inspectLayers(l.layers, id, summary);
            } else if (optional(function () { return l.kind === LayerKind.TEXT; })) {
                node.text = {
                    contents: optional(function () { return l.textItem.contents; }),
                    font: optional(function () { return l.textItem.font; }),
                    sizePt: optional(function () { return l.textItem.size.as("pt"); })
                };
            }
            list.push(node);
        }
        return list;
    }

    function inspect(file) {
        var before = app.documents.length, i, openDoc, previous = {};
        for (i = 0; i < before; i++) {
            openDoc = app.documents[i];
            previous["d" + openDoc.id] = true;
            if (optional(function () { return openDoc.fullName.fsName.toLowerCase(); }) === file.fsName.toLowerCase()) {
                throw new Error("该文件已在 Photoshop 中打开，请先自行保存并关闭它。" + file.name);
            }
        }
        var doc = app.open(file);
        // Never close a document that was open before this script ran.
        if (app.documents.length <= before || previous["d" + doc.id]) {
            throw new Error("未打开独立文档，已停止检查。");
        }
        try {
            var summary = { layers: 0, unreadableDescriptors: 0 };
            return {
                file: file.name,
                document: {
                    widthPx: doc.width.as("px"), heightPx: doc.height.as("px"),
                    resolution: doc.resolution, mode: String(doc.mode),
                    bitsPerChannel: String(doc.bitsPerChannel), channels: doc.channels.length,
                    profile: optional(function () { return doc.colorProfileName; })
                },
                layers: inspectLayers(doc.layers, null, summary), summary: summary
            };
        } finally {
            doc.close(SaveOptions.DONOTSAVECHANGES);
        }
    }

    function indexLayers(nodes, map, skips) {
        var i, l, key;
        for (i = 0; i < nodes.length; i++) {
            l = nodes[i];
            key = "l" + l.id;
            if (l.id === null || map.hasOwnProperty(key)) {
                skips.push(l.name);
                map[key] = null;
            } else map[key] = l;
            if (l.children) indexLayers(l.children, map, skips);
        }
    }

    function differences(a, b) {
        var keys = [], k;
        for (k in a) {
            if (a.hasOwnProperty(k) && k !== "children" && stringify(a[k]) !== stringify(b[k])) keys.push(k);
        }
        return keys;
    }

    function compare(a, b) {
        var left = {}, right = {}, k, changes;
        var diff = {
            documentFields: differences(a.document, b.document),
            addedIDs: [], removedIDs: [], changed: [], ambiguousNames: []
        };
        indexLayers(a.layers, left, diff.ambiguousNames);
        indexLayers(b.layers, right, diff.ambiguousNames);
        for (k in left) {
            if (!left.hasOwnProperty(k) || !left[k]) continue;
            if (!right.hasOwnProperty(k)) diff.removedIDs.push(left[k].id);
            else if (right[k]) {
                changes = differences(left[k], right[k]);
                if (changes.length) diff.changed.push({ id: left[k].id, fields: changes });
            }
        }
        for (k in right) {
            if (right.hasOwnProperty(k) && right[k] && !left.hasOwnProperty(k)) diff.addedIDs.push(right[k].id);
        }
        return diff;
    }

    try {
        var original = File.openDialog("选择原始 PSD 或 PSB");
        if (!original) return;
        var edited = File.openDialog("选择 PhotoSuper 另存的 PSD 或 PSB");
        if (!edited) return;
        if (!/\.ps[db]$/i.test(original.name) || !/\.ps[db]$/i.test(edited.name) ||
            original.fsName.toLowerCase() === edited.fsName.toLowerCase()) {
            throw new Error("请选择两份不同的 PSD 或 PSB 文件。");
        }
        var output = File.saveDialog("新建检查报告（.json），报告包含图层名称和文字原文");
        if (!output) return;
        if (!/\.json$/i.test(output.name)) output = new File(output.fsName + ".json");
        if (output.exists) throw new Error("报告文件已存在，请换用新文件名。");
        var a = inspect(original);
        var b = inspect(edited);
        var report = stringify({
            schema: 1, photoshop: String(app.version), original: a, edited: b, differences: compare(a, b)
        });
        if (output.exists) throw new Error("报告文件已存在，已停止写入。");
        output.encoding = "UTF-8";
        if (!output.open("w")) throw new Error("无法创建报告文件。");
        try {
            if (!output.write(report)) throw new Error("未能写完检查报告。");
        } finally {
            output.close();
        }
        alert("报告已保存。请核对预期修改，并在 Photoshop 中检查画面和实际可编辑性。\n" + output.fsName);
    } catch (error) {
        alert("PhotoSuper 检查已停止。\n" + String(error));
    }
}());
