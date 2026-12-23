import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {buildSync} from 'esbuild'
import {fileURLToPath} from 'node:url'

const src=fileURLToPath(new URL('../src/flowtu',import.meta.url))
const {outputFiles}=buildSync({stdin:{resolveDir:src,contents:"export * from './workbench-copy';export * from './studio-language';export * from './NightFerryDemo'"},bundle:true,write:false,format:'esm',platform:'node',logLevel:'silent'})
const {caption,studioLanguages,languageCode,nightCopy,nightLabel}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'))
const languages=Object.keys(studioLanguages)
test('timeline harmony shows the actual detectors and scopes in all workbench locales',()=>{
    const text='和弦来自选区 · ChordFormer Full · 5-model ensemble\n调号 D 来自同段合奏 · OpenKeyScan 3'
    for(const lang of languages){
        const translated=caption(text,lang)
        assert.match(translated,/ChordFormer Full · 5-model ensemble/)
        assert.match(translated,/OpenKeyScan 3/)
        const report=caption('查看上次和声分析\n选区 · 00:00.00 – 00:04.00 · 时长 00:04.00\n范围内有 1 条音频轨和 2 条 MIDI 轨，共 3 个片段。\n分析用时 0:08',lang)
        assert.match(report,/00:04\.00/)
        assert.match(report,/0:08/)
        if(['en','es','pt','ko'].includes(lang))assert.doesNotMatch(report,/[一-鿿]/)
        if(lang!=='zh-CN'){
            assert.notEqual(caption('本地基础分析（仅识别大小三和弦）',lang),'本地基础分析（仅识别大小三和弦）')
            assert.doesNotMatch(translated,/来自|同段合奏|选区/)
        }
    }
})
test('Every caption keeps the six locale slots and exact substitution fields',()=>{
    const rows=JSON.parse(readFileSync(src+'/workbench-captions.json','utf8'))
    assert.deepEqual(languages,['en','zh-CN','es','pt','ja','ko'])
    for(const [key,row] of Object.entries(rows)){
        assert.equal(row.length,languages.length,key)
        for(const [i,value] of row.entries()){
            assert.ok(value.trim(),key)
            assert.deepEqual((value.match(/%\d/g)??[]).sort(),(key.match(/%\d/g)??[]).sort(),key)
            if([0,2,3].includes(i))assert.doesNotMatch(value,/[一-鿿가-힣ぁ-ヿ]/,key)
        }
    }
})
test('Language selection, Night Ferry, reference and split commands work in nested menus',()=>{
    for(const [i,lang] of languages.entries()){
        assert.equal(languageCode(['en-US','zh','es-ES','pt_BR','ja-JP','ko-KR'][i]),lang)
        for(const copy of ['Try demo · Night Ferry','分轨服务','正在本机预判人声…','参考创作','按来源分轨','参考上下文','局部重绘','仅使用当前选区音频','主输出电平 · dBFS','按乐器分轨','Closing Project?']){
            if(lang!=='zh-CN'&&/[一-鿿]/.test(copy))assert.notEqual(caption(copy,lang),copy,lang+copy)
            if(lang!=='en'&&!/[一-鿿]/.test(copy))assert.notEqual(caption(copy,lang),copy,lang+copy)
        }
        const area=caption('选区 0:16.9 – 0:19.3 · 1 小节',lang)
        assert.ok(area.includes('0:16.9 – 0:19.3'),area)
        assert.ok(area.endsWith(['1 bar','1 小节','1 compás','1 compasso','1 小節','1마디'][i]),area)
        assert.equal(caption(' $&.aiff · 00:04.00 ',lang),' $&.aiff · 00:04.00 ')
        assert.equal(caption('00:04.123',lang),'00:04.123')
        assert.ok(caption('片段操作 · 小提琴 $1.aiff',lang).endsWith('小提琴 $1.aiff'))
    }
    assert.equal(caption('Share · 导出','en'),'Share · Export')
    assert.equal(caption('120 BPM · 4/4 · C · 1 条参考轨','en'),'120 BPM · 4/4 · C · 1 reference track')
    assert.equal(caption('120 BPM · 4/4 · C · 2 条参考轨','en'),'120 BPM · 4/4 · C · 2 reference tracks')
    assert.equal(caption('生成详情与添加选项','en'),'Generation details and placement options')
    assert.equal(caption('Bass','es'),'Bajo')
    assert.equal(caption('Drums','es'),'Batería')
    assert.equal(languageCode('unknown'),undefined)
})
test('Every Night Ferry source language can switch to every destination without reloading',()=>{
    for(const source of Object.values(nightCopy))for(const lang of languages){
        for(const field of ['title','guitar','drums','bass','piano']){
            assert.equal(nightLabel(source[field],lang),nightCopy[lang][field])
        }
        for(const field of ['ready','changed','retry'])assert.equal(caption(source[field],lang),nightCopy[lang][field])
        assert.equal(caption(source.loading+' 2 / 4',lang),nightCopy[lang].loading+' 2 / 4')
        assert.ok(caption('12:12:25 AM  '+source.ready,lang).endsWith(nightCopy[lang].ready))
    }
})
test('Clip, track and file actions retain literal user text in all languages',()=>{
    for(const lang of languages){
        const user='Save · 夜航  $1 / $& · Bass'
        for(const source of ['片段操作 · '+user,'Select '+user,'Resize track height · '+user,
            user+' · 单击选中片段，拖选自定范围，双击编辑',user+' added to Assets']){
            assert.ok(caption(source,lang).includes(user),lang+' '+source)
        }
    }
})
test('Dubbing, edit feedback, close confirmation and alternate demo labels have localized text',()=>{
    for(const lang of languages){
        for(const source of ['配音','选区配音','添加配音轨','配音与音效','已选择 配音','已保留在生成记录，未自动入轨。','循环选区',
            '放弃更改','Ctrl + 单击归零','⌘ + 单击归零','+1 半音','-3 半音','夜航 · 第 8 小节 B7','吉他 · 修正后 B7','夜航 · 扩写']){
            if(['en','pt','es'].includes(lang))assert.doesNotMatch(caption(source,lang),/[一-鿿]/,source)
        }
    }
    assert.equal(caption('You will lose all progress!','zh-CN'),'未保存的更改将丢失。')
    assert.equal(caption('放弃更改','en'),'Discard changes')
    assert.equal(caption('⌘ + 单击归零','en'),'⌘ + Click to reset')
    assert.equal(caption('吉他 · 修正后 B7','en'),'Guitar · Corrected B7')
})
test('Agent history separates the harmonic analysis from the MIDI insertion report',()=>{
    const source='工程 100 BPM · 调性 Em · 和弦轨 Em7 → Am7 → B7 → Em7 → D → Am7 → B7\n贝斯已加入新 MIDI 轨，共 16 个音符。'
    assert.equal(caption(source,'en'),'Project tempo 100 BPM · Key Em · Chord track Em7 → Am7 → B7 → Em7 → D → Am7 → B7\nAdded Bass to a new MIDI track with 16 notes.')
    for(const lang of ['en','es','pt']){
        assert.doesNotMatch(caption(source,lang),/[一-鿿]/)
        assert.doesNotMatch(caption('旋律转写已加入新 MIDI 轨，共 7 个音符。仅提取单旋律，原音频已保留。',lang),/[一-鿿]/)
        for(const title of ['贝斯','氛围铺底','拨弦','合成主音','钟琴','电钢琴','钢琴','鼓组','和声','旋律转写'])
            assert.doesNotMatch(caption(title+' · MIDI',lang),/[一-鿿]/)
    }
})

test('Music Workbench localizes both provider menus, fee notices and audio limits',()=>{
    const labels=['歌曲','关闭音乐工作台','音乐工作台说明','Lyria · 仅发送文字与音乐参数 · 可能产生费用',
        'Mureka · 上传选区或文件，写词与生成分别计费','MP3 / M4A / WAV · 最大 128 MB','Mureka · 选择哼唱成歌',
        '哼唱成歌','原创歌曲','尾部续写','新增独奏轨','参考创作','Remix · 重新编曲','局部改词','按乐器分轨']
    for(const lang of ['en','es','pt','ko'])for(const label of labels)assert.doesNotMatch(caption(label,lang),/[一-鿿]/,lang+label)
    assert.equal(caption('歌曲','en'),'Song')
    assert.equal(caption('1 小节','en'),'1 bar')
    assert.equal(caption('2 小节','en'),'2 bars')
})

test('collaboration code, QR, expiry and join labels are localized in all six languages',async()=>{
    const {roomMessages}=await import('../src/flowtu/room-messages.ts')
    for(const line of roomMessages.split('\n')){
        const row=line.split('|')
        assert.equal(row.length,languages.length)
        for(const [i,lang] of languages.entries()){
            assert.ok(row[i].trim())
            assert.equal(caption(row[1],lang),row[i])
        }
    }
})

test('Single-stem actions, hover instructions and output checks cover all six locales',async()=>{
    const {lyriaAction,detectLyriaAction}=await import('../src/flowtu/lyria-actions.ts')
    const messages=['混音已加入新轨，默认静音。请单独试听。','Lyria 返回的时长与参考音频不符，未继续生成或落轨。',
        'Lyria 未返回可提取的混音版本，已停止。','Lyria 返回了原混音，未能提取新增声部。','选区超出参考音频，请重新选取。',
        '新增声部几乎无声，已保留在生成记录中。','描述唱法，或粘贴歌词…',
        '签名原版随工程加密保存。续编时请使用生成时的 Lyria 密钥。','请选中完整原曲或打开生成记录，使用签名版本续编人声。',
        '已加入含伴奏的混音，默认静音。可在生成记录中试听。']
    for(const [kind,ref,en] of [['stem',false,'Generate Stem'],['stem',true,'Add & Isolate'],['add-part',true,'Add'],
        ['isolate',true,'Isolate'],['swap',true,'Swap'],['remove',true,'Remove']]){
        const [title,tip]=lyriaAction(kind,ref)
        assert.equal(caption(title,'en'),en)
        assert.equal(caption('Guitar · '+title+' · 3','en'),'Guitar · '+en+' · 3')
        messages.push(title,tip)
    }
    for(const message of messages){
        assert.equal(caption(message,'zh-CN'),message)
        for(const lang of ['en','es','pt','ja','ko'])assert.notEqual(caption(message,lang),message,lang+' '+message)
    }
    assert.equal(detectLyriaAction('Add & Isolate guitar'),'stem')
    assert.equal(detectLyriaAction('添加并提取声部'),'stem')
    assert.equal(detectLyriaAction('生成单声部'),'stem')
    assert.equal(detectLyriaAction('添加声部'),'add-part')
    assert.equal(detectLyriaAction('提取声部'),'isolate')
})
