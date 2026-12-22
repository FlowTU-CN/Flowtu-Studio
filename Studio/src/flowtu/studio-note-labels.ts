import {studioLanguage} from './studio-language'

const labels={
    piano:['Piano roll','钢琴卷帘窗','Piano roll','Piano roll','ピアノロール','피아노 롤'],
    select:['Select / marquee','选择 / 框选','Seleccionar / marco','Selecionar / moldura','選択 / 範囲選択','선택 / 영역 선택'],
    pencil:['Draw notes','铅笔绘制','Dibujar notas','Desenhar notas','ノートを描く','음표 그리기'],
    erase:['Erase','橡皮擦','Borrar','Apagar','消しゴム','지우개'],
    split:['Split note','剪刀分割','Dividir nota','Dividir nota','ノートを分割','음표 자르기'],
    all:['Select all','全选','Seleccionar todo','Selecionar tudo','すべて選択','모두 선택'],
    snap:['Snap to grid','吸附网格','Ajustar a la cuadrícula','Ajustar à grade','グリッドに吸着','그리드에 맞춤'],
    grid:['Grid','网格','Cuadrícula','Grade','グリッド','그리드'],
    quantize:['Quantize','量化','Cuantizar','Quantizar','クオンタイズ','퀀타이즈'],
    up:['Up a semitone','升半音','Subir un semitono','Subir um semitom','半音上げる','반음 올리기'],
    down:['Down a semitone','降半音','Bajar un semitono','Descer um semitom','半音下げる','반음 내리기'],
    duplicate:['Duplicate','复制到后方','Duplicar','Duplicar','複製','복제'],
    copy:['Copy notes','复制音符','Copiar notas','Copiar notas','ノートをコピー','음표 복사'],
    paste:['Paste at cursor','粘贴到光标','Pegar en el cursor','Colar no cursor','カーソル位置に貼り付け','커서에 붙여넣기'],
    cursor:['Click to set paste position','点击设置粘贴位置','Haz clic para ubicar el pegado','Clique para definir onde colar','クリックで貼り付け位置を指定','클릭하여 붙여넣기 위치 지정'],
    paint:['Drag to draw velocity','拖动绘制力度','Arrastra para dibujar la velocidad','Arraste para desenhar a velocidade','ドラッグでベロシティを描く','드래그하여 벨로시티 그리기'],
    noRoom:['No room after selection','选区后方空间不足','Sin espacio tras la selección','Sem espaço após a seleção','選択範囲の後に空きがありません','선택 뒤 공간 부족'],
    remove:['Delete notes','删除音符','Eliminar notas','Excluir notas','ノートを削除','음표 삭제'],
    undo:['Undo','撤销','Deshacer','Desfazer','元に戻す','실행 취소'],
    redo:['Redo','重做','Rehacer','Refazer','やり直す','다시 실행'],
    'zoom-in':['Zoom in','放大','Acercar','Ampliar','拡大','확대'],
    'zoom-out':['Zoom out','缩小','Alejar','Reduzir','縮小','축소'],
    fit:['Fit loop','适配循环','Ajustar al bucle','Ajustar ao loop','ループ全体を表示','루프 맞춤'],
    close:['Close','关闭','Cerrar','Fechar','閉じる','닫기'],
    velocity:['Velocity','力度','Velocidad','Velocidade','ベロシティ','벨로시티'],
    start:['Start (beats)','起点 / 拍','Inicio (pulsos)','Início (tempos)','開始 (拍)','시작 (박)'],
    length:['Length (beats)','时值 / 拍','Duración (pulsos)','Duração (tempos)','長さ (拍)','길이 (박)'],
    pitch:['Pitch','音高','Tono','Altura','音高','음높이'],
    selected:['Selected','已选','Selección','Seleção','選択中','선택됨'],
    hint:['Double-click to add · Drag the right edge to resize · Alt skips snap · Edits affect all loop repeats',
        '双击添加 · 拖右边缘调整时值 · Alt 暂停吸附 · 编辑同步到循环的所有重复位置',
        'Doble clic para añadir · Arrastra el borde derecho para ajustar · Alt desactiva el ajuste · Cambia todas las repeticiones',
        'Duplo clique para adicionar · Arraste a borda direita para ajustar · Alt ignora a grade · Altera todas as repetições',
        'ダブルクリックで追加 · 右端をドラッグして長さ調整 · Alt で吸着解除 · 全ループに反映',
        '더블 클릭으로 추가 · 오른쪽 끝으로 길이 조절 · Alt로 맞춤 해제 · 모든 루프에 적용']
}
export type NoteLabel=keyof typeof labels
export function noteLabel(key:NoteLabel){
    return labels[key][['en','zh-CN','es','pt','ja','ko'].indexOf(studioLanguage())]
}
