"""Build Studio's offline GM packs. Run at repo root with the path to FluidR3_GM.sf2."""
import hashlib
import json
from pathlib import Path
import struct
import sys
import uuid

out = Path('public/instruments')
source = Path(sys.argv[1]).read_bytes()
license_text = (out / 'FluidR3-LICENSE.txt').read_text()
assert hashlib.sha256(source).hexdigest() in license_text
assert source[:4] == b'RIFF' and source[8:12] == b'sfbk'


def children(data):
    at = 0
    while at < len(data):
        tag, size = struct.unpack_from('<4sI', data, at)
        yield tag, data[at+8:at+8+size]
        at += 8 + size + (size & 1)


def chunk(tag, data):
    return struct.pack('<4sI', tag, len(data)) + data + bytes(len(data) & 1)


def word(data, offset=0):
    return struct.unpack_from('<H', data, offset)[0]


def patch(data, at, value):
    return data[:at] + struct.pack('<H', value) + data[at+2:]


lists = {data[:4]: dict(children(data[4:])) for tag, data in children(source[12:]) if tag == b'LIST'}
info = lists[b'INFO']
pcm = lists[b'sdta'][b'smpl']
sizes = {'phdr':38, 'pbag':4, 'pmod':10, 'pgen':4, 'inst':22, 'ibag':4, 'imod':10, 'igen':4, 'shdr':46}
table = {}
for tag, stride in sizes.items():
    buf = lists[b'pdta'][tag.encode()]
    table[tag] = [buf[i:i+stride] for i in range(0,len(buf),stride)]


# Preserve sample data, synthesis parameters and modulators. Rebase every
# table reference, including both directions of each stereo sample link.
def pack(presets, title):
    new = {tag: [] for tag in table}

    def zones(indices, header, offset, prefix, opcode):
        bag, mod, gen = (prefix + suffix for suffix in ('bag','mod','gen'))
        refs = {}
        for index in indices:
            row = table[header][index]
            new[header].append(patch(row, offset, len(new[bag])))
            for i in range(word(row, offset), word(table[header][index+1], offset)):
                zone, limit = table[bag][i:i+2]
                new[bag].append(struct.pack('<HH', len(new[gen]), len(new[mod])))
                new[mod].extend(table[mod][word(zone,2):word(limit,2)])
                for item in table[gen][word(zone):word(limit)]:
                    if word(item) == opcode:
                        item = patch(item, 2, refs.setdefault(word(item,2), len(refs)))
                    new[gen].append(item)
        new[header].append(patch(table[header][-1], offset, len(new[bag])))
        new[bag].append(struct.pack('<HH', len(new[gen]), len(new[mod])))
        new[gen].append(bytes(sizes[gen]))
        new[mod].append(bytes(sizes[mod]))
        return refs

    instruments = zones(presets, 'phdr', 24, 'p', 41)
    samples = zones(instruments, 'inst', 20, 'i', 53)
    def partner(index):
        # In this original bank even stereo shdr links are zero. The 485
        # L/R pairs are adjacent. Verify both names and channel types.
        row = table['shdr'][index]
        channel = word(row,44)
        other = index + (1 if channel == 4 else -1)
        paired = table['shdr'][other]
        assert word(paired,44) == 6-channel
        assert paired[:20].replace(b'(L', b'(R') == row[:20].replace(b'(L', b'(R')
        return other
    for index in list(samples):
        if word(table['shdr'][index],44) in (2,4):
            samples.setdefault(partner(index), len(samples))
    audio = bytearray()
    for index in samples:
        row = table['shdr'][index]
        start, end, loop1, loop2 = struct.unpack_from('<IIII', row, 20)
        delta = len(audio)//2 - start
        audio += pcm[start*2:end*2] + bytes(92)
        rebased = [x+delta if start <= x <= end else 0 for x in (start,end,loop1,loop2)]
        row = row[:20] + struct.pack('<IIII', *rebased) + row[36:]
        new['shdr'].append(patch(row, 42, samples[partner(index)] if word(row,44) in (2,4) else 0))
    new['shdr'].append(table['shdr'][-1])
    # Embed the full notice so .flowtu and SF2 exports carry the license too.
    def text(s):
        data = s.encode('ascii') + bytes(1)
        return data + bytes(len(data) & 1)
    data = b'INFO' + chunk(b'ifil', info[b'ifil']) + chunk(b'isng', info[b'isng']) + chunk(b'INAM', text(title))
    data += chunk(b'IENG', text('Frank Wen')) + chunk(b'ICMT', text(license_text))
    pdta = b'pdta' + b''.join(chunk(k.encode(), b''.join(v)) for k,v in new.items())
    return chunk(b'RIFF', b'sfbk' + chunk(b'LIST', data) + chunk(b'LIST', b'sdta' + chunk(b'smpl',audio)) + chunk(b'LIST',pdta))


families = ['Pianos','Mallets','Organs','Guitars','Bass','Strings','Ensemble','Brass','Reeds','Pipes',
            'Leads','Pads','Textures','World','Percussion','Effects','Drums']
groups = {}
for index, row in enumerate(table['phdr'][:-1]):
    program, bank = struct.unpack_from('<HH', row, 20)
    if bank not in (0,128):
        continue
    family = 'Drums' if bank == 128 else families[program//8]
    if bank == 0 and program <= 3:
        family = 'Grand'
    groups.setdefault(family, []).append((program, index, bank))
catalog = []
for family, group in sorted(groups.items(), key=lambda item: min(x[2]*128+x[0] for x in item[1])):
    ordered = sorted(group)
    name = 'FluidR3 ' + family
    bundle = pack([i for _,i,_ in ordered], name)
    digest = hashlib.sha256(bundle).digest()
    filename = f'fluid-r3-{family.lower()}-{digest.hex()[:8]}.sf2'
    (out / filename).write_bytes(bundle)
    entries = [dict(name=table['phdr'][i][:20].split(b'\0')[0].decode('latin1').strip(), bank=bank, program=program, index=j)
               for j,(program,i,bank) in enumerate(ordered)]
    catalog.append(dict(name=name, size=len(bundle), uuid=str(uuid.UUID(bytes=digest[:16])), url='instruments/'+filename, presets=entries))
    print(filename, len(bundle), [e['name'] for e in entries])
Path('src/flowtu/StudioInstrumentPresets.json').write_text(json.dumps(catalog, indent=2, ensure_ascii=False)+'\n')
