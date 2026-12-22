import type {StudioLanguage} from './studio-language'

export type NightVersion='arrange'|'redraw'|'lock'|'producer'|'console'

export function nightVersion(search:URLSearchParams):NightVersion|undefined{
    if(search.get('example')==='mix')return 'arrange'
    if(search.get('example')!=='night')return
    const score=search.get('score')
    return score==='lock'||score==='arrange'||score==='producer'||score==='console'?score:'redraw'
}

// A demo tab should inherit the language, never a room invitation or private query.
export function nightLink(language:StudioLanguage,version:NightVersion='arrange'){
    const query=new URLSearchParams({example:'night'})
    if(version!=='redraw')query.set('score',version)
    query.set('lang',language==='zh-CN'?'zh':language)
    return '/?'+query
}

// Keep the original project data in its creation language. The display layer
// can translate a demo label only while its owner and original value match.
export const nightLabelsKey='flowtu:night-ferry:labels:v1'
export const nightCopy={
    'zh-CN':{
        consoleReady:'已加载全轨混音。贝斯降低 2 dB，吉他偏右 20%，鼓组开启压缩。撤销可恢复原混音。',
        producerReady:'已选中第 9–12 小节的试听候选版。按空格从第 8 小节试听，撤销可恢复原四轨。',
        title:'夜航',guitar:'吉他',drums:'鼓组',bass:'贝斯',piano:'钢琴',
        loading:'正在载入《夜航》…',ready:'《夜航》已就绪。按空格播放，点轨道上的 S 独奏。',
        retry:'试听素材未加载，请重试。',changed:'工程已切换或更改，已取消试听载入。'
    },
    en:{
        consoleReady:'Full mix loaded. Bass −2 dB, guitar 20% right, drums compressed. Undo restores the original mix.',
        producerReady:'GPT mix selected for bars 9–12. Press Space to play from bar 8. Undo restores the four original tracks.',
        title:'Night Ferry',guitar:'Guitar',drums:'Drums',bass:'Bass',piano:'Piano',
        loading:'Loading Night Ferry…',ready:'Night Ferry is ready. Press Space to play or click S to hear one track.',
        retry:'Could not load the demo audio. Try again.',changed:'The project changed. Demo loading was canceled.'
    },
    es:{
        consoleReady:'Mezcla global. Bajo −2 dB, guitarra 20 % a la derecha y compresión en la batería. Deshacer restaura la mezcla original.',
        producerReady:'Mezcla de GPT seleccionada en los compases 9–12. Pulsa Espacio para escuchar desde el 8. Deshacer restaura las cuatro pistas.',
        title:'Night Ferry',guitar:'Guitarra',drums:'Batería',bass:'Bajo',piano:'Piano',
        loading:'Cargando Night Ferry…',ready:'Night Ferry está listo. Pulsa Espacio para reproducir o S para escuchar una pista.',
        retry:'No se pudo cargar el audio de la demo. Inténtalo de nuevo.',changed:'El proyecto cambió. Se canceló la carga de la demo.'
    },
    pt:{
        consoleReady:'Mixagem global. Baixo −2 dB, guitarra 20% à direita e compressão na bateria. Desfaça para restaurar a mixagem original.',
        producerReady:'Mixagem do GPT selecionada nos compassos 9–12. Pressione Espaço para ouvir a partir do 8. Desfazer restaura as quatro pistas.',
        title:'Night Ferry',guitar:'Guitarra',drums:'Bateria',bass:'Baixo',piano:'Piano',
        loading:'Carregando Night Ferry…',ready:'Night Ferry está pronto. Pressione Espaço para ouvir ou clique em S para isolar uma faixa.',
        retry:'Não foi possível carregar o áudio da demonstração. Tente de novo.',changed:'O projeto mudou. A demonstração foi cancelada.'
    },
    ja:{
        consoleReady:'全体ミックス。ベース −2 dB、ギター右 20%、ドラムにコンプレッサー。取り消すと元に戻ります。',
        producerReady:'9〜12 小節の GPT ミックスを選択しました。スペースで 8 小節目から再生。取り消すと元の 4 トラックに戻ります。',
        title:'夜航',guitar:'ギター',drums:'ドラム',bass:'ベース',piano:'ピアノ',
        loading:'「夜航」を読み込み中…',ready:'「夜航」を読み込みました。スペースキーで再生、S でソロ再生できます。',
        retry:'デモ音源を読み込めません。もう一度お試しください。',changed:'プロジェクトが変更されたため、デモの読み込みを中止しました。'
    },
    ko:{
        consoleReady:'전체 믹스. 베이스 −2 dB, 기타 오른쪽 20%, 드럼 압축. 실행 취소로 원래 믹스를 복원합니다.',
        producerReady:'9~12마디의 GPT 믹스를 선택했습니다. 스페이스바로 8마디부터 듣고 실행 취소로 원래 네 트랙을 복원할 수 있습니다.',
        title:'야항',guitar:'기타',drums:'드럼',bass:'베이스',piano:'피아노',
        loading:'야항 불러오는 중…',ready:'야항을 불러왔습니다. 스페이스바로 재생하거나 S를 눌러 한 트랙만 들으세요.',
        retry:'데모 오디오를 불러오지 못했습니다. 다시 시도하세요.',changed:'프로젝트가 변경되어 데모 로딩을 취소했습니다.'
    }
} as const
