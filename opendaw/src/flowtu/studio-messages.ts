// English source and translations are kept together so a command has the same meaning in every workspace.
export const studioMessages = `
Language|语言|Idioma|Idioma|言語|언어
Studio request failed (HTTP {0}).|Studio 请求失败（HTTP {0}）。|La solicitud de Studio falló (HTTP {0}).|A solicitação do Studio falhou (HTTP {0}).|Studio のリクエストが失敗しました（HTTP {0}）。|Studio 요청에 실패했습니다(HTTP {0}).
Describe the music before submitting a generation.|请先描述要生成的音乐。|Describe la música antes de iniciar la generación.|Descreva a música antes de iniciar a geração.|生成する音楽の説明を入力してください。|생성할 음악을 먼저 설명해 주세요.
Lyrics are required for songs with vocals.|生成带人声的歌曲需要填写歌词。|Las canciones con voz requieren letra.|Músicas com voz precisam de letra.|ボーカル入りの曲には歌詞が必要です。|보컬이 있는 곡에는 가사가 필요합니다.
Home|主页|Inicio|Início|ホーム|홈
Flowtu home|Flowtu 主页|Inicio de Flowtu|Início do Flowtu|Flowtu ホーム|Flowtu 홈
File|文件|Archivo|Arquivo|ファイル|파일
Import|导入|Importar|Importar|読み込み|가져오기
Library|资源库|Biblioteca|Biblioteca|ライブラリ|라이브러리
Inserts|插入效果|Inserciones|Inserts|インサート|인서트
New Project|新建工程|Nuevo proyecto|Novo projeto|新規プロジェクト|새 프로젝트
New project|新建工程|Nuevo proyecto|Novo projeto|新規プロジェクト|새 프로젝트
Open|打开|Abrir|Abrir|開く|열기
Save|保存|Guardar|Salvar|保存|저장
Export WAV|导出 WAV|Exportar WAV|Exportar WAV|WAV 書き出し|WAV 내보내기
Export|导出|Exportar|Exportar|書き出し|내보내기
Export stems|导出分轨|Exportar pistas|Exportar faixas|ステム書き出し|스템 내보내기
Source|源代码|Código fuente|Código-fonte|ソースコード|소스 코드
Help|帮助|Ayuda|Ajuda|ヘルプ|도움말
Video|视频|Vídeo|Vídeo|映像|비디오
Audio|音频|Audio|Áudio|オーディオ|오디오
Media|媒体|Medios|Mídia|メディア|미디어
Import audio or MIDI|导入音频或 MIDI|Importar audio o MIDI|Importar áudio ou MIDI|オーディオ・MIDI 読み込み|오디오 또는 MIDI 가져오기
Audio destination|音频目标轨|Destino de audio|Destino do áudio|オーディオの読み込み先|오디오 대상
Import media|导入媒体|Importar medios|Importar mídia|メディアを読み込む|미디어 가져오기
Import reference video|导入参考视频|Importar vídeo de referencia|Importar vídeo de referência|リファレンス映像を読み込む|참조 영상 가져오기
Import original audio|导入视频原声|Importar audio original|Importar áudio original|元の音声を読み込む|원본 오디오 가져오기
Create a new audio track aligned with the video.|新建与画面对齐的音轨。|Crea una pista de audio sincronizada con el vídeo.|Cria uma faixa de áudio sincronizada com o vídeo.|映像に同期したオーディオトラックを作成します。|영상과 동기화된 오디오 트랙을 만듭니다.
The video monitor stays muted. Its soundtrack plays through the new track and can be edited separately.|视频监视器保持静音，原声通过新音轨播放，可单独编辑。|El monitor queda silenciado. El sonido se reproduce y se edita en la nueva pista.|O monitor fica mudo. O som é reproduzido e editado na nova faixa.|映像モニターはミュートされ、元の音声は新しいトラックで再生・編集できます。|영상 모니터는 음소거됩니다. 원음은 새 트랙에서 재생하고 편집할 수 있습니다.
Destination|导入到|Destino|Destino|読み込み先|대상
Existing track|已有轨道|Pista existente|Faixa existente|既存トラック|기존 트랙
New track|新建轨道|Nueva pista|Nova faixa|新規トラック|새 트랙
Assets only|仅加入素材库|Solo biblioteca|Somente biblioteca|ライブラリのみ|미디어 보관함에만 추가
Use in Music Creation or FlowDeck.|可用于音乐创作或 FlowDeck。|Disponible en Creación musical o FlowDeck.|Disponível em Criação musical ou FlowDeck.|音楽制作または FlowDeck で使えます。|음악 제작 또는 FlowDeck에서 사용할 수 있습니다.
Cancel|取消|Cancelar|Cancelar|キャンセル|취소
Output|输出|Salida|Saída|出力|출력
Stereo mix|立体声混音|Mezcla estéreo|Mix estéreo|ステレオミックス|스테레오 믹스
All tracks (.zip)|全部分轨 (.zip)|Todas las pistas (.zip)|Todas as faixas (.zip)|全トラック (.zip)|모든 트랙 (.zip)
Processing|效果处理|Procesamiento|Processamento|処理|처리
With effects|带效果器|Con efectos|Com efeitos|エフェクトあり|이펙트 포함
Include inserts, sends and master effects.|包含插入、发送和总线效果。|Incluye inserciones, envíos y efectos del máster.|Inclui inserts, envios e efeitos do master.|インサート、センド、マスターエフェクトを含みます。|인서트, 센드, 마스터 이펙트를 포함합니다.
Dry|干声|Sin efectos|Sem efeitos|ドライ|드라이
Keep instruments, clip edits, volume and pan.|保留乐器、片段编辑、音量和声像。|Conserva instrumentos, ediciones, volumen y panorama.|Mantém instrumentos, edições, volume e panorama.|音源、クリップ編集、音量、パンを保持します。|악기, 클립 편집, 볼륨과 팬을 유지합니다.
{0} aligned stereo WAV files|{0} 个对齐的立体声 WAV 文件|{0} archivos WAV estéreo alineados|{0} arquivos WAV estéreo alinhados|位置の揃ったステレオ WAV ファイル {0} 個|시작점이 같은 스테레오 WAV 파일 {0}개
Work area|工作区|Área de trabajo|Área de trabalho|作業範囲|작업 영역
Select a work area on the timeline first.|请先在时间线上选择工作区。|Selecciona un área de trabajo en la línea de tiempo.|Selecione uma área de trabalho na linha do tempo.|先にタイムラインの作業範囲を選んでください。|먼저 타임라인에서 작업 영역을 선택하세요.
Preparing audio…|正在准备音频…|Preparando audio…|Preparando áudio…|オーディオを準備中…|오디오 준비 중…
Cancelling…|正在取消…|Cancelando…|Cancelando…|キャンセル中…|취소 중…
Rendering {0}%|正在渲染 {0}%|Renderizando {0}%|Renderizando {0}%|レンダリング中 {0}%|렌더링 중 {0}%
Ready|就绪|Listo|Pronto|準備完了|준비됨
Starting audio engine…|正在启动音频引擎…|Iniciando el motor de audio…|Iniciando o motor de áudio…|オーディオエンジンを起動中…|오디오 엔진 시작 중…
Keyboard & appearance…|快捷键与外观…|Teclado y apariencia…|Teclado e aparência…|キーボードと外観…|단축키 및 모양…
Studio settings|工作室设置|Ajustes del estudio|Configurações do estúdio|スタジオ設定|스튜디오 설정
Editing shortcuts|编辑快捷键|Atajos de edición|Atalhos de edição|編集ショートカット|편집 단축키
Device skin|设备皮肤|Tema de dispositivos|Tema dos dispositivos|デバイステーマ|장치 테마
Done|完成|Listo|Concluído|完了|완료
Move routing window|移动路由窗口|Mover ventana de ruteo|Mover janela de roteamento|ルーティングウィンドウを移動|라우팅 창 이동
Drag to move the window. Double-click to center.|拖动可移动窗口，双击可居中。|Arrastra para mover la ventana. Haz doble clic para centrarla.|Arraste para mover a janela. Clique duas vezes para centralizar.|ドラッグでウィンドウを移動、ダブルクリックで中央に戻します。|드래그하여 창을 이동하고 두 번 클릭하여 가운데로 돌립니다.
Audio routing|音频路由|Ruteo de audio|Roteamento de áudio|オーディオルーティング|오디오 라우팅
Routing|路由|Ruteo|Roteamento|ルーティング|라우팅
Open audio routing canvas|打开音频路由画布|Abrir el lienzo de ruteo|Abrir a tela de roteamento|ルーティング画面を開く|라우팅 캔버스 열기
Auto layout|自动排版|Organizar|Organizar|自動整列|자동 정렬
Fit|适应画布|Encajar|Enquadrar|全体表示|화면 맞춤
Zoom|缩放|Zoom|Zoom|ズーム|확대/축소
Zoom in|放大|Acercar|Ampliar|拡大|확대
Zoom out|缩小|Alejar|Reduzir|縮小|축소
Color palette|配色方案|Paleta de colores|Paleta de cores|カラーパレット|색상 팔레트
Palette|配色|Paleta|Paleta|パレット|팔레트
Pop out device|在独立窗口打开设备|Abrir dispositivo en otra ventana|Abrir dispositivo em outra janela|デバイスを別ウィンドウで開く|새 창에서 장치 열기
No presets available|暂无预设|No hay preajustes disponibles|Nenhuma predefinição disponível|プリセットはありません|사용 가능한 프리셋 없음
Device color|设备颜色|Color del dispositivo|Cor do dispositivo|デバイスの色|장치 색상
Node color|节点颜色|Color del nodo|Cor do nó|ノードの色|노드 색상
Use palette color|恢复方案配色|Usar color de la paleta|Usar cor da paleta|パレットの色を使う|팔레트 색상 사용
Arrange nodes from input to output|按信号流向排列节点|Ordenar nodos de entrada a salida|Organizar nós da entrada à saída|入力から出力へノードを整列|입력에서 출력 순으로 노드 정렬
Fit all nodes|显示全部节点|Mostrar todos los nodos|Mostrar todos os nós|すべてのノードを表示|모든 노드 보기
Open device editor|打开设备编辑器|Abrir editor de dispositivo|Abrir editor do dispositivo|デバイスエディターを開く|장치 편집기 열기
Wheel to zoom · Drag background to pan|滚轮缩放 · 拖动画布平移|Rueda para zoom · Arrastra el fondo para desplazar|Role para ampliar · Arraste o fundo para mover|ホイールでズーム · 背景をドラッグして移動|휠로 확대/축소 · 배경을 끌어 이동
＋ Bus|＋ 总线|＋ Bus|＋ Bus|＋ バス|＋ 버스
＋ FX node|＋ 效果节点|＋ Nodo FX|＋ Nó de FX|＋ FX ノード|＋ FX 노드
Effect for new FX node|新节点效果器|Efecto del nuevo nodo|Efeito do novo nó|新規ノードのエフェクト|새 노드 이펙트
Pop out ↗|独立窗口 ↗|Abrir ventana ↗|Destacar ↗|別ウインドウ ↗|새 창 ↗
Close|关闭|Cerrar|Fechar|閉じる|닫기
Connect Out or Send to an In. Select a cable to edit it.|从 Out 或 Send 连至 In。点击连线即可编辑。|Conecta Out o Send a In. Selecciona un cable para editarlo.|Conecte Out ou Send a In. Selecione um cabo para editá-lo.|Out または Send を In へ接続します。ケーブルを選んで編集できます。|Out 또는 Send를 In에 연결하세요. 케이블을 선택해 편집할 수 있습니다.
Connect Out or Send to an In.|从 Out 或 Send 连至 In。|Conecta Out o Send a In.|Conecte Out ou Send a In.|Out または Send を In に接続します。|Out 또는 Send를 In에 연결하세요.
Disconnected.|已断开连接。|Desconectado.|Desconectado.|切断しました。|연결을 해제했습니다.
Connected.|已连接。|Conectado.|Conectado.|接続しました。|연결했습니다.
Disconnect|断开连接|Desconectar|Desconectar|切断|연결 해제
{0} output · choose an In|{0} 输出 · 请选择输入端|Salida de {0} · elige una entrada|Saída de {0} · selecione uma entrada|{0} 出力 · 入力を選択|{0} 출력 · 입력 선택
{0} send · choose an In|{0} 发送 · 请选择输入端|Envío de {0} · elige una entrada|Envio de {0} · selecione uma entrada|{0} センド · 入力を選択|{0} 센드 · 입력 선택
Editor|编辑器|Editor|Editor|エディター|편집기
Mixer|调音台|Mezclador|Mixer|ミキサー|믹서
Instruments & Inserts|乐器与插入效果|Instrumentos e inserciones|Instrumentos e inserts|音源とインサート|악기 및 인서트
Single|单面板|Un panel|Um painel|単一|단일
Multiple|多面板|Varios|Vários|複数|여러 패널
Open one panel at a time|单独打开面板|Abrir un panel a la vez|Abrir um painel de cada vez|パネルを一つずつ開く|패널 하나씩 열기
Open several panels together|同时打开多个面板|Abrir varios paneles a la vez|Abrir vários painéis juntos|複数のパネルを同時に開く|여러 패널 함께 열기
Add Effect|添加效果器|Añadir efecto|Adicionar efeito|エフェクトを追加|이펙트 추가
Add FX|添加 FX|Añadir FX|Adicionar FX|FX 追加|FX 추가
Undo|撤销|Deshacer|Desfazer|取り消す|실행 취소
Redo|重做|Rehacer|Refazer|やり直す|다시 실행
Smart|智能工具|Inteligente|Inteligente|スマート|스마트
Smart / select|智能 / 选择|Inteligente / selección|Inteligente / seleção|スマート / 選択|스마트 / 선택
Actions|操作|Acciones|Ações|操作|작업
Snap|吸附|Ajuste|Encaixe|スナップ|스냅
Edit|编辑|Editar|Editar|編集|편집
View|视图|Vista|Exibir|表示|보기
Automation|自动化|Automatización|Automação|オートメーション|오토메이션
Range|范围|Rango|Intervalo|範囲|범위
Range selection|范围选择|Selección de rango|Seleção de intervalo|範囲選択|범위 선택
Trim|修边|Recortar|Aparar|トリム|트림
Blade|刀片|Cuchilla|Lâmina|ブレード|블레이드
Fade|淡化|Fundido|Fade|フェード|페이드
Mute|静音|Silenciar|Silenciar|ミュート|음소거
Erase|擦除|Borrar|Apagar|消しゴム|지우개
Cut|剪切|Cortar|Recortar|切り取り|잘라내기
Copy|复制|Copiar|Copiar|コピー|복사
Paste|粘贴|Pegar|Colar|ペースト|붙여넣기
Split at Cursor|在光标处分割|Dividir en el cursor|Dividir no cursor|カーソルで分割|커서에서 분할
Duplicate|制作副本|Duplicar|Duplicar|複製|복제
Delete|删除|Eliminar|Excluir|削除|삭제
Loop Selection|循环所选范围|Repetir selección|Repetir seleção|選択範囲をループ|선택 영역 반복
Clip edges and grid|片段边缘与网格|Bordes y cuadrícula|Bordas e grade|クリップ端とグリッド|클립 경계와 그리드
Clip edges only|仅片段边缘|Solo bordes de clip|Somente bordas do clipe|クリップ端のみ|클립 경계만
Grid only|仅网格|Solo cuadrícula|Somente grade|グリッドのみ|그리드만
No grid|无网格|Sin cuadrícula|Sem grade|グリッドなし|그리드 없음
Grid spacing|网格间距|Espaciado de cuadrícula|Espaçamento da grade|グリッド間隔|그리드 간격
Show Editor|显示编辑器|Mostrar editor|Mostrar editor|エディターを表示|편집기 표시
Hide Editor|隐藏编辑器|Ocultar editor|Ocultar editor|エディターを隠す|편집기 숨기기
Track height|轨道高度|Altura de pista|Altura da faixa|トラックの高さ|트랙 높이
Set all…|统一设置…|Aplicar a todas…|Aplicar a todas…|すべてに適用…|모두 설정…
New track folder…|新建轨道文件夹…|Nueva carpeta de pistas…|Nova pasta de faixas…|新規トラックフォルダー…|새 트랙 폴더…
Zoom In|放大|Acercar|Ampliar|拡大|확대
Zoom Out|缩小|Alejar|Reduzir|縮小|축소
Fit Selection / Project|适应所选范围 / 工程|Ajustar selección / proyecto|Ajustar seleção / projeto|選択範囲 / プロジェクトを表示|선택 영역 / 프로젝트 맞춤
Full Screen|全屏|Pantalla completa|Tela cheia|全画面|전체 화면
Exit Full Screen|退出全屏|Salir de pantalla completa|Sair da tela cheia|全画面を終了|전체 화면 종료
Pinch anywhere to zoom|双指捏合以缩放|Pellizca para hacer zoom|Use a pinça para ampliar|ピンチでズーム|핀치로 확대/축소
Clip Inspector · Fades / Gain|片段检查器 · 淡化 / 增益|Inspector de clip · Fundidos / ganancia|Inspetor de clipe · Fades / ganho|クリップ設定 · フェード / ゲイン|클립 설정 · 페이드 / 게인
Play / Pause|播放 / 暂停|Reproducir / pausar|Reproduzir / pausar|再生 / 一時停止|재생 / 일시 정지
Split|分割|Dividir|Dividir|分割|분할
Locators to selection|定位点匹配选区|Localizadores a la selección|Localizadores na seleção|選択範囲にロケーターを設定|선택 영역에 로케이터 설정
Zoom out / in|缩小 / 放大|Alejar / acercar|Reduzir / ampliar|縮小 / 拡大|축소 / 확대
Go to In / Out|跳转至入点 / 出点|Ir a entrada / salida|Ir para entrada / saída|イン / アウトへ移動|인 / 아웃으로 이동
Cycle on / off|开关循环|Activar / desactivar ciclo|Ativar / desativar ciclo|サイクル切替|사이클 켜기 / 끄기
Start|起点|Inicio|Início|開始|시작
End|终点|Fin|Fim|終了|끝
Split Range|分割选区|Dividir rango|Dividir intervalo|範囲を分割|범위 분할
Delete Range|删除选区|Eliminar rango|Excluir intervalo|範囲を削除|범위 삭제
Loop Range|循环选区|Repetir rango|Repetir intervalo|範囲をループ|범위 반복
Clear Range|清除选区|Borrar selección|Limpar seleção|範囲を解除|범위 해제
Volume Env|音量包络|Envolvente de volumen|Envelope de volume|音量エンベロープ|볼륨 엔벌로프
Pan Env|声像包络|Envolvente de panorama|Envelope de pan|パンエンベロープ|팬 엔벌로프
Read|读取|Leer|Ler|読み込み|읽기
Display|时间显示|Visualización|Exibição|表示形式|표시 형식
Time|时间|Tiempo|Tempo|時間|시간
Timecode|时间码|Código de tiempo|Timecode|タイムコード|타임코드
Time + frames|时间 + 帧|Tiempo + fotogramas|Tempo + quadros|時間 + フレーム|시간 + 프레임
Frame rate|帧率|Frecuencia de fotogramas|Taxa de quadros|フレームレート|프레임 속도
Choose instrument sound|选择乐器音色|Elegir sonido de instrumento|Escolher timbre do instrumento|楽器の音色を選択|악기 음색 선택
Choose audio sample|选择音频采样|Elegir muestra de audio|Escolher amostra de áudio|オーディオサンプルを選択|오디오 샘플 선택
Search sounds or banks|搜索音色或音色库|Buscar sonidos o bancos|Buscar timbres ou bancos|音色やバンクを検索|음색 또는 뱅크 검색
Instrument sounds|乐器音色|Sonidos de instrumentos|Timbres de instrumentos|楽器の音色|악기 음색
Studio sounds|常用音色|Sonidos de estudio|Timbres de estúdio|基本音色|기본 음색
Import SoundFont…|导入 SoundFont…|Importar SoundFont…|Importar SoundFont…|SoundFontを読み込む…|SoundFont 가져오기…
Apply sound|应用音色|Aplicar sonido|Aplicar timbre|音色を適用|음색 적용
{0} sounds|{0} 个音色|{0} sonidos|{0} timbres|{0} 音色|음색 {0}개
Could not load the DX7 banks.|DX7 音色库加载失败。|No se pudieron cargar los bancos DX7.|Não foi possível carregar os bancos DX7.|DX7バンクを読み込めませんでした。|DX7 뱅크를 불러오지 못했습니다.
Upright Piano|立式钢琴|Piano vertical|Piano vertical|アップライトピアノ|업라이트 피아노
Sampled instruments|采样乐器|Instrumentos muestreados|Instrumentos sampleados|サンプル音源|샘플 악기
Loading piano…|正在加载钢琴…|Cargando el piano…|Carregando o piano…|ピアノを読み込み中…|피아노 불러오는 중…
Electric Piano|电钢琴|Piano eléctrico|Piano elétrico|エレクトリックピアノ|일렉트릭 피아노
Pluck|拨弦|Punteado|Dedilhado|プラック|플럭
Lead|主音|Solista|Solo|リード|리드
Bell|钟声|Campana|Sino|ベル|벨
`.trim()

