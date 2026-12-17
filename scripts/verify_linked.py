"""Independent reader for Photoshop embedded assets, including bounded legacy records."""
from io import BytesIO
from psd_tools.psd.linked_layer import LinkedLayer
from types import SimpleNamespace


def asset(doc,layer):
    obj = layer.smart_object
    block = doc.tagged_blocks.get(b'lnk2')
    if not block or not isinstance(block.data, bytes):
        return obj
    # Two source PSDs declare v2 while storing the exact 15-byte empty
    # child ID/time/lock trailer. psd-tools rejects the entire container.
    # Decode each bounded item independently with psd-tools and require
    # the known trailer. Unexpected unparsed data still fails this test.
    data = BytesIO(block.data)
    found = None
    while data.tell() < len(block.data):
        n = int.from_bytes(data.read(8),'big')
        assert 8 <= n <= len(block.data)-data.tell()
        record = BytesIO(data.read(n))
        part = LinkedLayer.read(record)
        tail = record.read()
        assert not tail or (part.version == 2 and tail == bytes.fromhex('00000001' + '00'*11))
        padding = (-n)%4
        assert data.read(padding) == bytes(padding)
        if part.uuid == obj.unique_id:
            assert found is None and part.kind.value == b'liFD'
            found = SimpleNamespace(kind='data', filename=part.filename.rstrip('\0'),
                                    data=part.data, unique_id=part.uuid,
                                    transform_box=obj.transform_box, individual=True)
    assert found is not None
    return found
