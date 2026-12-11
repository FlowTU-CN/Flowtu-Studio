// Local worker messages can arrive in Chinese from older Studio installations.
export const workerRows = `
Run chord analysis in Studio on this computer.|请在本机 Studio 分析和声。|Ejecuta el análisis de acordes en Studio en este equipo.|Execute a análise de acordes no Studio deste computador.|このコンピューターの Studio でコードを解析してください。|이 컴퓨터의 Studio에서 코드를 분석하세요.
Start from Chord analysis in Studio.|请从 Studio 的「和声分析」开始。|Abre Análisis de acordes en Studio.|Abra Análise de acordes no Studio.|Studio のコード解析から開始してください。|Studio의 코드 분석에서 시작하세요.
The audio exceeds 512 MB. Choose a shorter clip.|音频超过 512 MB，请选择较短的片段。|El audio supera los 512 MB. Elige un clip más corto.|O áudio excede 512 MB. Escolha um clipe menor.|音声が 512 MB を超えています。短いクリップを選んでください。|오디오가 512 MB를 초과합니다. 더 짧은 클립을 선택하세요.
Another analysis is running. Try again when it finishes.|已有音频正在分析，请稍后重试。|Hay otro análisis en curso. Inténtalo cuando termine.|Outra análise está em execução. Tente novamente quando terminar.|別の解析を実行中です。終了後に再試行してください。|다른 분석이 진행 중입니다. 완료 후 다시 시도하세요.
The local chord analyzer is missing. Restore the ChordFormer Full components or run the setup script.|本机缺少和声分析环境，请恢复 ChordFormer Full 本机组件包或运行和声安装脚本。|Falta el analizador de acordes. Restaura los componentes de ChordFormer Full o ejecuta el instalador.|O analisador de acordes está ausente. Restaure os componentes do ChordFormer Full ou execute o instalador.|ローカル解析環境がありません。ChordFormer Full の復元またはセットアップを実行してください。|로컬 코드 분석기가 없습니다. ChordFormer Full 구성 요소를 복원하거나 설치 스크립트를 실행하세요.
The audio exceeds 512 MB.|音频超过 512 MB。|El audio supera los 512 MB.|O áudio excede 512 MB.|音声が 512 MB を超えています。|오디오가 512 MB를 초과합니다.
Select WAV audio from the project.|请提供工程中的 WAV 音频。|Selecciona audio WAV del proyecto.|Selecione áudio WAV do projeto.|プロジェクト内の WAV 音声を選んでください。|프로젝트의 WAV 오디오를 선택하세요.
Local chord analysis failed.|本机和声分析失败。|Falló el análisis local de acordes.|A análise local de acordes falhou.|ローカルのコード解析に失敗しました。|로컬 코드 분석에 실패했습니다.
Run tempo analysis in Studio on this computer.|请在本机 Studio 分析速度。|Ejecuta el análisis de tempo en Studio en este equipo.|Execute a análise de andamento no Studio deste computador.|このコンピューターの Studio でテンポを解析してください。|이 컴퓨터의 Studio에서 템포를 분석하세요.
Start from Calibrate tempo in Pro Mode.|请从专业模式的「校准速度」开始分析。|Selecciona Ajustar tempo en el modo profesional.|Selecione Ajustar andamento no modo profissional.|プロモードのテンポ補正から開始してください。|전문 모드의 템포 보정에서 시작하세요.
Local beat analysis failed.|本机节拍分析失败。|Falló el análisis local del pulso.|A análise local de batidas falhou.|ローカルの拍解析に失敗しました。|로컬 박자 분석에 실패했습니다.
Run transcription in FlowTU Studio on this computer.|请在本机 FlowTU Studio 使用音轨转录。|Ejecuta la transcripción en FlowTU Studio en este equipo.|Execute a transcrição no FlowTU Studio deste computador.|このコンピューターの FlowTU Studio で採譜してください。|이 컴퓨터의 FlowTU Studio에서 변환하세요.
Start transcription from the track context menu.|请从音轨右键菜单发起转录。|Inicia la transcripción desde el menú contextual de la pista.|Inicie a transcrição no menu de contexto da faixa.|トラックの右クリックメニューから採譜を開始してください。|트랙의 컨텍스트 메뉴에서 변환을 시작하세요.
Another track is being transcribed. Try again when it finishes.|另一条音轨正在转录，请在完成后重试。|Se está transcribiendo otra pista. Inténtalo cuando termine.|Outra faixa está sendo transcrita. Tente novamente quando terminar.|別のトラックを採譜中です。終了後に再試行してください。|다른 트랙을 변환 중입니다. 완료 후 다시 시도하세요.
No valid WAV audio was received. Select a project track again.|未收到有效的 WAV 音频，请重新选择工程里的音轨。|No se recibió audio WAV válido. Vuelve a elegir una pista del proyecto.|Nenhum WAV válido foi recebido. Selecione novamente uma faixa do projeto.|有効な WAV 音声を受信できませんでした。トラックを選び直してください。|올바른 WAV 오디오를 받지 못했습니다. 프로젝트 트랙을 다시 선택하세요.
The local Dettato runtime is missing.|找不到本机 Dettato 运行环境。|No se encuentra el entorno local de Dettato.|O ambiente local do Dettato não foi encontrado.|ローカルの Dettato 実行環境がありません。|로컬 Dettato 실행 환경이 없습니다.
Audio transcription failed.|音频转录失败。|Falló la transcripción del audio.|A transcrição do áudio falhou.|音声の採譜に失敗しました。|오디오 변환에 실패했습니다.
The audio contains invalid samples.|音频含无效采样。|El audio contiene muestras no válidas.|O áudio contém amostras inválidas.|音声に無効なサンプルがあります。|오디오에 잘못된 샘플이 있습니다.
The local beat model is missing. Run scripts/beat-calibrate/setup.py.|找不到本地节拍模型，请运行 scripts/beat-calibrate/setup.py。|Falta el modelo de pulso local. Ejecuta scripts/beat-calibrate/setup.py.|O modelo de batidas local está ausente. Execute scripts/beat-calibrate/setup.py.|ローカルの拍モデルがありません。scripts/beat-calibrate/setup.py を実行してください。|로컬 박자 모델이 없습니다. scripts/beat-calibrate/setup.py를 실행하세요.
The audio is too short or quiet to determine a beat.|音频太短或接近静音，无法确定节拍。|El audio es demasiado corto o silencioso para detectar un pulso.|O áudio é muito curto ou silencioso para detectar batidas.|音声が短いか静かすぎるため拍を判定できません。|오디오가 너무 짧거나 조용해 박을 감지할 수 없습니다.
No stable rhythmic changes were found.|未发现稳定的节奏变化。|No se encontraron cambios rítmicos estables.|Nenhuma mudança rítmica estável foi encontrada.|安定したリズム変化が見つかりませんでした。|안정적인 리듬 변화를 찾지 못했습니다.
The pulse is ambiguous in places. The surrounding beat rate was retained.|局部有倍速或细分拍的歧义，已优先保留相邻段落的基本拍。|El pulso es ambiguo en algunos tramos. Se conserva el pulso de las secciones adyacentes.|A pulsação é ambígua em alguns trechos. Foi mantida a pulsação das seções vizinhas.|一部の拍の細分が不確かなので、前後の基本拍を維持しました。|일부 구간의 박 분할이 불분명해 인접 구간의 기본 박을 유지했습니다.
Too few consecutive beats were reliable. Choose a longer rhythmic passage.|可靠的连续拍点不足，建议选择有清晰节奏的较长片段。|Hay pocos pulsos consecutivos fiables. Elige un pasaje rítmico más largo.|Há poucas batidas consecutivas confiáveis. Selecione um trecho rítmico mais longo.|連続した拍が十分に検出されません。明瞭なリズムの長い区間を選んでください。|신뢰할 만한 연속 박이 부족합니다. 리듬이 뚜렷한 긴 구간을 선택하세요.
The downbeat is unclear. Listen or set the meter manually.|小节重音不够明确，建议试听或手动选择拍号。|El primer tiempo no es claro. Escucha o indica el compás manualmente.|O primeiro tempo não está claro. Ouça ou defina o compasso manualmente.|小節頭が不明瞭です。試聴するか拍子を手動で設定してください。|마디의 첫 박이 불분명합니다. 들어 보거나 박자표를 직접 지정하세요.
This meter has several possible notations. Listen to confirm.|非常规或复合拍的记谱方式可能有多种，请试听确认。|Este compás admite varias notaciones. Escucha para confirmarlo.|Há várias notações possíveis para esse compasso. Ouça para confirmar.|この拍子には複数の記譜方法があります。試聴して確認してください。|이 박자에는 여러 표기가 가능합니다. 들어 보고 확인하세요.
A gap may contain a rest or missed beats. Listen before applying a fixed tempo.|有一段听不到连续拍点，可能存在休止或漏拍。建议听完停顿再决定是否校准到固定速度。|Una pausa puede contener un silencio o pulsos omitidos. Escucha antes de aplicar un tempo fijo.|Uma lacuna pode conter uma pausa ou batidas ausentes. Ouça antes de aplicar um andamento fixo.|休符または拍の欠落が考えられます。固定テンポを適用する前に試聴してください。|쉼표이거나 박을 놓친 구간이 있을 수 있습니다. 고정 템포 적용 전에 들어 보세요.
Some beats are irregular. Listen before applying.|局部拍点不规则，应用前请试听。|Hay pulsos irregulares. Escucha antes de aplicar.|Algumas batidas são irregulares. Ouça antes de aplicar.|一部の拍が不規則です。適用前に試聴してください。|일부 박이 불규칙합니다. 적용 전에 들어 보세요.
The audio is empty or contains invalid samples.|音频为空或含无效采样。|El audio está vacío o contiene muestras no válidas.|O áudio está vazio ou contém amostras inválidas.|音声が空か、無効なサンプルがあります。|오디오가 비어 있거나 잘못된 샘플이 있습니다.
The model returned invalid notes.|模型输出含无效音符。|El modelo devolvió notas no válidas.|O modelo retornou notas inválidas.|モデルが無効な音符を返しました。|모델이 잘못된 음표를 반환했습니다.
The local htdemucs_6s model is missing. Try standard Dettato transcription.|本机缺少 htdemucs_6s 分轨模型。可先选择普通 Dettato 转录。|Falta el modelo local htdemucs_6s. Prueba la transcripción normal de Dettato.|O modelo local htdemucs_6s está ausente. Use a transcrição padrão do Dettato.|ローカルの htdemucs_6s モデルがありません。通常の Dettato 採譜をお試しください。|로컬 htdemucs_6s 모델이 없습니다. 일반 Dettato 변환을 사용하세요.
The ChordFormer code does not match the model version.|ChordFormer 源码与指定模型版本不符。|El código de ChordFormer no corresponde a la versión del modelo.|O código do ChordFormer não corresponde à versão do modelo.|ChordFormer のコードとモデルのバージョンが一致しません。|ChordFormer 코드와 모델 버전이 일치하지 않습니다.
The ChordFormer Full model is missing. Run the Studio chord analysis installer again.|本机缺少 ChordFormer Full 模型，请重新运行 Studio 和声分析安装程序。|Falta el modelo ChordFormer Full. Vuelve a ejecutar el instalador de análisis de acordes.|O modelo ChordFormer Full está ausente. Execute novamente o instalador da análise de acordes.|ChordFormer Full モデルがありません。コード解析のインストーラーを再実行してください。|ChordFormer Full 모델이 없습니다. 코드 분석 설치 프로그램을 다시 실행하세요.
`.trim()

// Audio analysis, transcription and WAV export UI: en | zh-CN | es | pt | ja | ko.
export const analysisMessages = [workerRows, `
Audio analysis request failed (HTTP {0}).|音频分析请求失败（HTTP {0}）。|La solicitud de análisis de audio falló (HTTP {0}).|A solicitação de análise de áudio falhou (HTTP {0}).|音声解析のリクエストが失敗しました（HTTP {0}）。|오디오 분석 요청에 실패했습니다(HTTP {0}).
Analysis details|分析详情|Detalles del análisis|Detalhes da análise|解析の詳細|분석 세부 정보
6/8 (two beats)|6/8（两大拍）|6/8 (dos pulsos)|6/8 (dois pulsos)|6/8（2拍）|6/8(두 박)
6/8 (six eighth notes)|6/8（六个八分音符）|6/8 (seis corcheas)|6/8 (seis colcheias)|6/8（8分音符6つ）|6/8(8분음표 여섯 개)
7/8 (seven eighth notes)|7/8（七个八分音符）|7/8 (siete corcheas)|7/8 (sete colcheias)|7/8（8分音符7つ）|7/8(8분음표 일곱 개)
A · Original|A · 原版|A · Original|A · Original|A · 原音|A · 원본
A follows the project tempo. B follows the detected beats. Turn off the metronome to hear the audio alone.|A 使用当前工程节拍，B 使用检测后的节拍。关闭节拍器可单听原音。|A sigue el tempo del proyecto y B los pulsos detectados. Desactiva el metrónomo para escuchar solo el audio.|A segue o andamento do projeto e B segue as batidas detectadas. Desative o metrônomo para ouvir só o áudio.|A は現在のテンポ、B は検出した拍に従います。原音だけを聴くにはメトロノームをオフにしてください。|A는 프로젝트 템포를, B는 감지한 박자를 따릅니다. 오디오만 들으려면 메트로놈을 끄세요.
A/B audition|A/B 试听|Escucha A/B|Audição A/B|A/B 試聴|A/B 비교 듣기
B · Calibrated|B · 校准后|B · Ajustado|B · Ajustado|B · 補正後|B · 보정 후
B stretches the audio without changing pitch. Switch versions to compare the same phrase.|B 使用保调拉伸。可在同一乐句切换两版试听。|B estira el audio conservando la afinación. Alterna las versiones para comparar la misma frase.|B alonga o áudio sem alterar a afinação. Alterne as versões para comparar a mesma frase.|B は音程を保って伸縮します。同じフレーズで切り替えて比較できます。|B는 음높이를 유지하며 길이를 조정합니다. 같은 구절에서 두 버전을 전환해 비교하세요.
BPM detection|BPM 检测|Detección de BPM|Detecção de BPM|BPM 検出|BPM 감지
Loom · Analysis progress|Loom · 分析过程|Loom · Progreso del análisis|Loom · Progresso da análise|Loom · 解析の進行状況|Loom · 분석 진행 상황
MIDI event position exceeds the file limit.|MIDI 事件位置超过文件支持的范围|La posición del evento MIDI supera el límite del archivo.|A posição do evento MIDI excede o limite do arquivo.|MIDI イベントの位置がファイルの上限を超えています。|MIDI 이벤트 위치가 파일 한도를 초과합니다.
The WAV header is valid.|WAV 文件头已通过检查。|La cabecera WAV es válida.|O cabeçalho WAV é válido.|WAV ヘッダーを確認しました。|WAV 헤더를 확인했습니다.
Septuple meter|七拍子|Compás septuple|Compasso setenário|7拍子|7박자
Triple meter|三拍子|Compás ternario|Compasso ternário|3拍子|3박자
Last analysis · Loom|上次分析 · Loom|Último análisis · Loom|Última análise · Loom|前回の解析 · Loom|최근 분석 · Loom
Download tempo model|下载速度模型|Descargar modelo de tempo|Baixar modelo de andamento|テンポモデルのダウンロード|템포 모델 다운로드
Duple meter|二拍子|Compás binario|Compasso binário|2拍子|2박자
Quintuple meter|五拍子|Compás quíntuple|Compasso quinário|5拍子|5박자
Estimate beats per minute from the selected audio.|从所选音频估计每分钟拍数。|Estimar los pulsos por minuto del audio seleccionado.|Estimar as batidas por minuto do áudio selecionado.|選択した音声から BPM を推定します。|선택한 오디오의 분당 박자 수를 추정합니다.
Estimate the key and key signature of the clip.|从片段中估计主调和调号。|Estimar la tonalidad y la armadura del clip.|Estimar a tonalidade e a armadura do clipe.|クリップの調と調号を推定します。|클립의 조성과 조표를 추정합니다.
Estimate tempo and meter from successive beats.|从连续拍点推算速度与拍号。|Estimar el tempo y el compás a partir de pulsos sucesivos.|Estimar o andamento e o compasso a partir de batidas sucessivas.|連続した拍からテンポと拍子を推定します。|연속된 박에서 템포와 박자표를 추정합니다.
Decode audio samples for the model.|从音频文件读取采样，准备模型输入。|Decodificar las muestras de audio para el modelo.|Decodificar as amostras de áudio para o modelo.|モデル用に音声サンプルをデコードします。|모델에 입력할 오디오 샘플을 디코딩합니다.
Detect pitch, onset and duration for each part.|从音频识别各声部的音高与起止时间。|Detectar altura, inicio y duración de cada parte.|Detectar altura, início e duração de cada parte.|各パートの音高、開始位置、長さを検出します。|각 파트의 음높이, 시작점, 길이를 감지합니다.
Estimate pulse|估算节拍脉冲|Estimar pulso|Estimar pulsação|拍の推定|박 추정
Follow the original tempo with the project grid|保留原曲速度变化，让工程网格跟随音频|Adaptar la cuadrícula al tempo original|Adaptar a grade ao andamento original|プロジェクトのグリッドを原曲のテンポに合わせる|프로젝트 그리드를 원곡 템포에 맞추기
Keep project meter|保留工程拍号|Conservar el compás del proyecto|Manter o compasso do projeto|プロジェクトの拍子を維持|프로젝트 박자표 유지
Close|关闭|Cerrar|Fechar|閉じる|닫기
Close audio analysis|关闭音频分析|Cerrar el análisis de audio|Fechar a análise de áudio|オーディオ解析を閉じる|오디오 분석 닫기
Write to chord track|写入和声轨|Escribir en la pista de acordes|Gravar na faixa de acordes|コードトラックに書き込む|코드 트랙에 기록
Analyze chords|分析和声|Analizar acordes|Analisar acordes|コードを解析|코드 분석
Analysis failed.|分析失败。|El análisis ha fallado.|A análise falhou.|解析に失敗しました。|분석에 실패했습니다.
The analyzer returned an invalid chord name or time.|分析服务返回了无效的和弦时间或名称。|El analizador devolvió un nombre o tiempo de acorde no válido.|O analisador retornou um nome ou tempo de acorde inválido.|解析結果に無効なコード名または時刻があります。|분석 결과에 잘못된 코드 이름 또는 시간이 있습니다.
The analyzer returned incomplete chord data.|分析服务返回的和弦结果不完整。|El analizador devolvió datos de acordes incompletos.|O analisador retornou dados de acordes incompletos.|解析結果のコードデータが不完全です。|코드 분석 결과가 불완전합니다.
Analysis type|分析类型|Tipo de análisis|Tipo de análise|解析の種類|분석 유형
Analysis results|分析结果|Resultados del análisis|Resultados da análise|解析結果|분석 결과
The connection closed before the analysis finished.|分析连接中断，尚未收到结果。|La conexión se cerró antes de terminar el análisis.|A conexão foi encerrada antes do fim da análise.|解析が終わる前に接続が切れました。|분석이 끝나기 전에 연결이 끊겼습니다.
Analyze duration and note onsets.|分析音频的持续时间和起音位置。|Analizar la duración y los inicios de nota.|Analisar a duração e os ataques das notas.|長さと音の立ち上がりを解析します。|길이와 음의 시작점을 분석합니다.
Analyze audio material|分析音频素材|Analizar material de audio|Analisar material de áudio|音声素材を解析|오디오 소재 분석
Keys by section|分段调性|Tonalidades por sección|Tonalidades por seção|区間ごとの調|구간별 조성
Separate instruments|分离乐器声部|Separar instrumentos|Separar instrumentos|楽器を分離|악기 분리
MIDI parts (ZIP)|分轨 MIDI（ZIP）|Partes MIDI (ZIP)|Partes MIDI (ZIP)|MIDI パート（ZIP）|MIDI 파트(ZIP)
The source track or tempo changed. Transcribe again.|原音轨或工程速度已变化，请重新转录。|La pista o el tempo cambió. Repite la transcripción.|A faixa ou o andamento mudou. Transcreva novamente.|元トラックまたはテンポが変わりました。再度採譜してください。|원본 트랙이나 템포가 바뀌었습니다. 다시 변환하세요.
The source audio file is unavailable.|原音频文件不可用。|El archivo de audio original no está disponible.|O arquivo de áudio original não está disponível.|元の音声ファイルを利用できません。|원본 오디오 파일을 사용할 수 없습니다.
Reference track|参考音轨|Pista de referencia|Faixa de referência|参照トラック|참조 트랙
Reference audio|参考音频|Audio de referencia|Áudio de referência|参照オーディオ|참조 오디오
The reference audio or project changed.|参考音频或工程已变化。|Cambió el audio de referencia o el proyecto.|O áudio de referência ou o projeto mudou.|参照音声またはプロジェクトが変わりました。|참조 오디오 또는 프로젝트가 변경되었습니다.
The reference audio or project tempo changed.|参考音频或工程速度已变化。|Cambió el audio de referencia o el tempo del proyecto.|O áudio de referência ou o andamento do projeto mudou.|参照音声またはプロジェクトのテンポが変わりました。|참조 오디오 또는 프로젝트 템포가 바뀌었습니다.
The reference audio or tempo changed. Run the analysis again.|参考音频或工程速度已变化，请重新分析。|Cambió el audio de referencia o el tempo. Repite el análisis.|O áudio de referência ou o andamento mudou. Analise novamente.|参照音声またはテンポが変わりました。もう一度解析してください。|참조 오디오 또는 템포가 바뀌었습니다. 다시 분석하세요.
Send the selected audio to the local analyzer.|发送选区音频至本机分析器。|Enviar el audio seleccionado al analizador local.|Enviar o áudio selecionado ao analisador local.|選択音声をローカルの解析器に送信します。|선택한 오디오를 로컬 분석기로 보냅니다.
Cancel|取消|Cancelar|Cancelar|キャンセル|취소
Cancel import|取消导入|Cancelar importación|Cancelar importação|読み込みをキャンセル|가져오기 취소
Compare A and B, then apply your changes.|可试听 A/B，确认后应用到工程。|Compara A y B y aplica los cambios.|Compare A e B e aplique as alterações.|A と B を聴き比べてから適用してください。|A와 B를 비교한 후 적용하세요.
Start local analyzer|启动本地分析器|Iniciar analizador local|Iniciar analisador local|ローカル解析を開始|로컬 분석기 시작
Start the local audio analysis process.|启动本机音频分析进程。|Iniciar el proceso local de análisis de audio.|Iniciar o processo local de análise de áudio.|ローカルの音声解析プロセスを開始します。|로컬 오디오 분석을 시작합니다.
Chord analysis|和声分析|Análisis de acordes|Análise de acordes|コード解析|코드 분석
Chord markers overlap.|和声标记的时间重叠。|Los marcadores de acordes se solapan.|Os marcadores de acordes se sobrepõem.|コードマーカーが重なっています。|코드 마커가 겹칩니다.
Invalid chord marker range.|和声标记的范围无效。|Rango de marcadores de acordes no válido.|Intervalo inválido de marcadores de acordes.|コードマーカーの範囲が無効です。|코드 마커 범위가 잘못되었습니다.
A chord marker is outside the selection.|和声标记超出选区。|Un marcador de acorde está fuera de la selección.|Um marcador de acorde está fora da seleção.|コードマーカーが選択範囲外にあります。|코드 마커가 선택 범위 밖에 있습니다.
Chord model · ChordFormer Full|和弦模型 ChordFormer Full|Modelo de acordes · ChordFormer Full|Modelo de acordes · ChordFormer Full|コードモデル · ChordFormer Full|코드 모델 · ChordFormer Full
Quadruple meter|四拍子|Compás cuaternario|Compasso quaternário|4拍子|4박자
Parts and instrument sounds|声部与回放音色|Partes y sonidos de instrumentos|Partes e timbres de instrumentos|パートと音色|파트 및 악기 음색
Compound meter|复合拍|Compás compuesto|Compasso composto|複合拍子|겹박자
Multitrack MIDI|多轨 MIDI|MIDI multipista|MIDI multipista|マルチトラック MIDI|멀티트랙 MIDI
Failed|失败|Fallido|Falhou|失敗|실패
Locate beats and downbeats.|定位拍点与小节重拍。|Localizar pulsos y primeros tiempos.|Localizar batidas e primeiros tempos.|各拍と小節の頭を特定します。|박과 마디의 첫 박을 찾습니다.
Audition from this change|定位试听到这个变化|Escuchar desde este cambio|Ouvir a partir desta mudança|この変化から試聴|이 변경 지점부터 듣기
Import MIDI|导入 MIDI|Importar MIDI|Importar MIDI|MIDI を読み込む|MIDI 가져오기
Align beats to transients.|将拍点与音频的瞬态强度对齐。|Alinear los pulsos con los transitorios.|Alinhar as batidas aos transientes.|拍をトランジェントに合わせます。|박을 트랜지언트에 맞춥니다.
Stretch audio to a fixed tempo|将音频校准至固定速度|Estirar el audio a un tempo fijo|Ajustar o áudio a um andamento fixo|音声を固定テンポに伸縮|오디오를 고정 템포에 맞추기
The open project changed.|工程已切换。|Se ha cambiado de proyecto.|O projeto aberto mudou.|プロジェクトが切り替わりました。|열린 프로젝트가 바뀌었습니다.
The project changed.|工程已变化。|El proyecto ha cambiado.|O projeto mudou.|プロジェクトが変更されました。|프로젝트가 변경되었습니다.
The project changed. Close this panel and analyze again.|工程已变化。请关闭面板后重新分析。|El proyecto ha cambiado. Cierra el panel y repite el análisis.|O projeto mudou. Feche este painel e repita a análise.|プロジェクトが変わりました。パネルを閉じて再度解析してください。|프로젝트가 바뀌었습니다. 패널을 닫고 다시 분석하세요.
The project or preview has closed.|工程或试听已关闭。|Se ha cerrado el proyecto o la vista previa.|O projeto ou a prévia foi fechado.|プロジェクトまたは試聴が閉じられました。|프로젝트 또는 미리 듣기가 닫혔습니다.
Project edits must run synchronously.|工程编辑事务必须同步执行。|Las ediciones deben ejecutarse de forma síncrona.|As edições devem ser executadas de forma síncrona.|編集は同期的に実行する必要があります。|프로젝트 편집은 동기적으로 실행해야 합니다.
Analysis closed.|已关闭分析。|Análisis cerrado.|Análise encerrada.|解析を終了しました。|분석을 닫았습니다.
Cancelled|已取消|Cancelado|Cancelado|キャンセル済み|취소됨
Detection cancelled.|已取消检测。|Detección cancelada.|Detecção cancelada.|検出をキャンセルしました。|감지를 취소했습니다.
Transcription cancelled.|已取消转录。|Transcripción cancelada.|Transcrição cancelada.|채보 취소|변환이 취소되었습니다.
Completed|已完成|Completado|Concluído|完了|완료
Applied to the timeline. You can undo this calibration.|已应用到工程。可在时间线上查看，也可撤销本次校准。|Aplicado a la línea de tiempo. Puedes deshacer el ajuste.|Aplicado à linha do tempo. Você pode desfazer o ajuste.|タイムラインに適用しました。この補正は取り消せます。|타임라인에 적용했습니다. 보정을 실행 취소할 수 있습니다.
Apply to project|应用到工程|Aplicar al proyecto|Aplicar ao projeto|プロジェクトに適用|프로젝트에 적용
Applying will enable the meter track, including saved meter changes outside the selection.|应用后将启用原先关闭的拍号轨，选区以外已保存的拍号也会生效。|Se activará la pista de compás, incluidos los cambios guardados fuera de la selección.|A faixa de compasso será ativada, incluindo alterações salvas fora da seleção.|拍子トラックが有効になり、選択範囲外の拍子変更も反映されます。|박자표 트랙이 활성화되어 선택 범위 밖에 저장된 박자표도 적용됩니다.
Applying will enable the tempo track, including saved tempo changes outside the selection.|应用后将启用原先关闭的速度轨，选区以外已保存的速度节点也会生效。|Se activará la pista de tempo, incluidos los cambios guardados fuera de la selección.|A faixa de andamento será ativada, incluindo alterações salvas fora da seleção.|テンポトラックが有効になり、選択範囲外のテンポ変更も反映されます。|템포 트랙이 활성화되어 선택 범위 밖에 저장된 템포도 적용됩니다.
Detect tempo|开始侦测速度|Detectar tempo|Detectar andamento|テンポを検出|템포 감지
Analyze harmony|开始分析和声|Analizar armonía|Analisar harmonia|和声を解析|화성 분석
The project or recording state changed.|当前工程或录音状态已变化。|Cambió el proyecto o el estado de grabación.|O projeto ou o estado da gravação mudou.|プロジェクトまたは録音状態が変わりました。|프로젝트 또는 녹음 상태가 변경되었습니다.
Selected clip|所选片段|Clip seleccionado|Clipe selecionado|選択中のクリップ|선택한 클립
Some selected audio files have not loaded.|所选片段中有音频文件尚未载入。|Hay archivos de audio seleccionados sin cargar.|Alguns arquivos de áudio selecionados não foram carregados.|一部の音声ファイルをまだ読み込んでいません。|일부 오디오 파일이 아직 로드되지 않았습니다.
Selected audio|所选音频|Audio seleccionado|Áudio selecionado|選択した音声|선택한 오디오
The audio will stretch to the target BPM. Tempo and meter will be written to the project. MIDI in this range will follow the new tempo.|所选音频将按目标 BPM 拉伸。速度和拍号写入工程轨，同一时段的 MIDI 会跟随新速度。|El audio se ajustará al tempo objetivo. Se escribirán el tempo y el compás en el proyecto. El MIDI del rango seguirá el nuevo tempo.|O áudio será ajustado ao BPM de destino. O andamento e o compasso serão gravados no projeto. O MIDI do intervalo seguirá o novo andamento.|音声を目標 BPM に伸縮し、テンポと拍子をプロジェクトに書き込みます。範囲内の MIDI は新しいテンポに従います。|오디오를 목표 BPM에 맞추고 프로젝트에 템포와 박자표를 기록합니다. 범위 내 MIDI는 새 템포를 따릅니다.
The selected audio is too short.|所选音频过短。|El audio seleccionado es demasiado corto.|O áudio selecionado é muito curto.|選択した音声が短すぎます。|선택한 오디오가 너무 짧습니다.
Meter|拍|Compás|Compasso|拍子|박자
Meter changes must fall on bar lines. The boundaries were aligned to the nearest available bars.|拍号只能在小节边界切换。选区结尾或后续的拍号已对齐到最近的可用小节。|Los cambios de compás deben coincidir con el inicio de un compás. Se han alineado los límites al compás disponible más cercano.|As mudanças de fórmula de compasso devem ocorrer no início de compassos. Os limites foram alinhados aos compassos disponíveis mais próximos.|拍子は小節線で切り替わります。境界を最も近い有効な小節線に合わせました。|박자표는 마디 경계에서 바뀝니다. 가장 가까운 마디 경계에 맞췄습니다.
Meter unconfirmed|拍号待确认|Compás sin confirmar|Compasso não confirmado|拍子は未確定|박자표 미확정
Set time signature|指定拍号|Especificar compás|Definir fórmula de compasso|拍子を指定|박자표 지정
Split MIDI by instrument (match sounds automatically)|按乐器拆分 MIDI（自动匹配音色）|Separar MIDI por instrumento (asignar sonidos automáticamente)|Separar MIDI por instrumento (atribuir timbres automaticamente)|楽器別に MIDI を分割（音色を自動選択）|악기별 MIDI 분리(음색 자동 매칭)
Arrange the pitch, duration and velocity of each part.|按声部整理音符的音高、时长与力度。|Organizar la altura, duración e intensidad de cada parte.|Organizar altura, duração e intensidade de cada parte.|各パートの音高、長さ、ベロシティを整理します。|각 파트의 음높이, 길이, 벨로시티를 정리합니다.
Render the selected timeline clips for analysis.|按工程时间线读取所选片段，生成供分析器读取的音频。|Renderizar los clips seleccionados para el análisis.|Renderizar os clipes selecionados para análise.|選択クリップを解析用にレンダリングします。|선택한 클립을 분석용으로 렌더링합니다.
Identify chords and their boundaries in the audio.|按音频窗口识别和弦及其起止位置。|Identificar los acordes y sus límites en el audio.|Identificar acordes e seus limites no áudio.|音声のコードとその境界を検出します。|오디오의 코드와 경계를 감지합니다.
Receive audio|接收音频|Recibir audio|Receber áudio|音声を受信|오디오 수신
Play|播放|Reproducir|Reproduzir|再生|재생
Spell chord names|整理和弦记谱|Escribir nombres de acordes|Grafar nomes dos acordes|コード表記を決定|코드 표기 결정
Organize notes|整理音符|Ordenar notas|Organizar notas|音符を整理|음표 정리
Create tracks and import|新建轨道并导入|Crear pistas e importar|Criar faixas e importar|トラックを作成して読み込む|트랙 생성 후 가져오기
No sharps or flats|无升降号|Sin sostenidos ni bemoles|Sem sustenidos ou bemóis|調号なし|올림표·내림표 없음
Invalid tempo calibration range.|无效的速度校准选区。|Rango de ajuste de tempo no válido.|Intervalo de ajuste de andamento inválido.|テンポ補正の範囲が無効です。|템포 보정 범위가 잘못되었습니다.
The clip was not found in the preview copy.|无法在试听副本中定位片段。|No se encontró el clip en la copia de escucha.|O clipe não foi encontrado na cópia de audição.|試聴用コピーにクリップが見つかりません。|미리 듣기 사본에 클립이 없습니다.
Could not map the calibrated tempo.|无法建立校准速度映射。|No se pudo asignar el tempo ajustado.|Não foi possível mapear o andamento ajustado.|補正後のテンポを割り当てられませんでした。|보정된 템포 맵을 만들 수 없습니다.
Create new MIDI tracks?|是否新建 MIDI 轨道？|¿Crear pistas MIDI nuevas?|Criar novas faixas MIDI?|新しい MIDI トラックを作成しますか？|새 MIDI 트랙을 만들까요?
Pause|暂停|Pausar|Pausar|一時停止|일시 정지
No matching sound|未找到音色|Sin sonido compatible|Nenhum timbre correspondente|該当する音色なし|일치하는 음색 없음
The local service is receiving the selected WAV audio.|本地服务正在接收所选片段的 WAV 数据。|El servicio local está recibiendo el WAV seleccionado.|O serviço local está recebendo o WAV selecionado.|ローカルサービスが選択部分の WAV を受信しています。|로컬 서비스가 선택한 WAV를 수신하고 있습니다.
Restart the Studio service to use the updated analyzer.|本机分析服务尚未更新，请重新启动 Studio 服务。|Reinicia el servicio de Studio para actualizar el analizador.|Reinicie o serviço do Studio para usar o analisador atualizado.|更新した解析器を使うには Studio サービスを再起動してください。|업데이트된 분석기를 사용하려면 Studio 서비스를 다시 시작하세요.
View tempo and meter changes|查看速度和拍号变化|Ver cambios de tempo y compás|Ver mudanças de andamento e compasso|テンポと拍子の変化を表示|템포 및 박자표 변경 보기
Calibration method|校准方式|Método de ajuste|Método de ajuste|補正方法|보정 방식
Calibrate tempo|校准速度|Ajustar tempo|Ajustar andamento|テンポを補正|템포 보정
Validate audio|校验音频|Validar audio|Validar áudio|音声を検証|오디오 검증
Check for a locally cached tempo model.|检查本机是否已有速度检测模型。|Comprobar si el modelo de tempo está en caché.|Verificar se o modelo de andamento está no cache local.|保存済みのテンポモデルを確認します。|로컬에 저장된 템포 모델을 확인합니다.
Check model cache|检查模型缓存|Comprobar caché del modelo|Verificar cache do modelo|モデルキャッシュを確認|모델 캐시 확인
Detect beats|检测拍点|Detectar pulsos|Detectar batidas|拍を検出|박 감지
Detect key|检测调性|Detectar tonalidad|Detectar tonalidade|調を検出|조성 감지
Estimate tempo|检测速度|Estimar tempo|Estimar andamento|テンポを推定|템포 추정
Writing to project…|正在写入工程…|Escribiendo en el proyecto…|Gravando no projeto…|プロジェクトに書き込み中…|프로젝트에 기록 중…
Preparing selected audio…|正在准备所选音频…|Preparando el audio seleccionado…|Preparando o áudio selecionado…|選択した音声を準備中…|선택한 오디오 준비 중…
Preparing calibrated tempo and meter tracks…|正在准备校准后的速度与拍号轨…|Preparando las pistas de tempo y compás ajustadas…|Preparando as faixas de andamento e compasso ajustadas…|補正後のテンポ・拍子トラックを準備中…|보정된 템포 및 박자표 트랙 준비 중…
Detecting beats, tempo changes and meter locally…|正在本机检测拍点、速度变化和拍号…|Detectando pulsos, cambios de tempo y compás en este equipo…|Detectando batidas, mudanças de andamento e compasso neste dispositivo…|拍、テンポ変化、拍子をローカルで検出中…|로컬에서 박, 템포 변화 및 박자표 감지 중…
Detecting the key and chords locally…|正在本机检测调性并分析和弦…|Detectando tonalidad y acordes en este equipo…|Detectando tonalidade e acordes neste dispositivo…|調とコードをローカルで解析中…|로컬에서 조성과 코드 분석 중…
Rendering the pitch-preserving version…|正在生成保调校正版…|Generando la versión con afinación conservada…|Gerando a versão com afinação preservada…|音程を保った補正版を生成中…|음높이를 유지한 보정본 생성 중…
Unpacking MIDI parts…|正在解包 MIDI 声部…|Descomprimiendo las partes MIDI…|Extraindo partes MIDI…|MIDI パートを展開中…|MIDI 파트 압축 해제 중…
Assigning sounds and importing MIDI tracks…|正在设置音色并导入 MIDI 轨…|Asignando sonidos e importando pistas MIDI…|Atribuindo timbres e importando faixas MIDI…|音色を設定して MIDI トラックを読み込み中…|음색을 설정하고 MIDI 트랙을 가져오는 중…
Reading selected audio…|正在读取选中的音频…|Leyendo el audio seleccionado…|Lendo o áudio selecionado…|選択した音声を読み込み中…|선택한 오디오 읽는 중…
Reading audio…|正在读取音频…|Leyendo audio…|Lendo áudio…|音声を読み込み中…|오디오 읽는 중…
Chord markers in this range were edited. Run the analysis again.|此区间的和声标记已被编辑，请重新分析。|Se editaron los marcadores de este rango. Repite el análisis.|Os marcadores neste intervalo foram editados. Analise novamente.|範囲内のコードマーカーが編集されました。再度解析してください。|이 범위의 코드 마커가 수정되었습니다. 다시 분석하세요.
Too few clear beats were detected.|没有检测到足够清晰的拍点。|Se detectaron muy pocos pulsos claros.|Foram detectadas poucas batidas claras.|明瞭な拍が十分に検出されませんでした。|뚜렷한 박이 충분히 감지되지 않았습니다.
The renderer returned empty audio.|渲染器返回的音频为空。|El renderizado devolvió audio vacío.|A renderização retornou áudio vazio.|レンダリング結果に音声がありません。|렌더링된 오디오가 비어 있습니다.
The clip is shorter than one musical tick.|片段短于一个音乐刻度。|El clip dura menos de un pulso MIDI.|O clipe dura menos de um pulso MIDI.|クリップが 1 ティックより短いです。|클립이 한 틱보다 짧습니다.
Build tempo and meter map|生成速度与拍号|Crear mapa de tempo y compás|Criar mapa de andamento e compasso|テンポと拍子のマップを作成|템포 및 박자표 맵 생성
Target BPM|目标 BPM|BPM objetivo|BPM de destino|目標 BPM|목표 BPM
Target tempo must be between 30 and 300 BPM.|目标速度需要在 30 到 300 BPM 之间。|El tempo objetivo debe estar entre 30 y 300 BPM.|O andamento de destino deve estar entre 30 e 300 BPM.|目標テンポは 30～300 BPM にしてください。|목표 템포는 30~300 BPM이어야 합니다.
Pending|等待开始|En espera|Aguardando|待機中|대기 중
Enharmonic spelling|等音记谱|Notación enarmónica|Grafia enarmônica|異名同音の表記|이명동음 표기
Material analysis|素材分析|Análisis de material|Análise de material|素材解析|소재 분석
Use the key to choose enharmonic chord spellings.|结合调性确定和弦名称和等音记谱。|Elegir la grafía enarmónica según la tonalidad.|Escolher a grafia enarmônica de acordo com a tonalidade.|調に合わせてコードの異名同音表記を選択します。|조성에 맞는 이명동음 코드 표기를 선택합니다.
Metronome|节拍器|Metrónomo|Metrônomo|メトロノーム|메트로놈
Unpack MIDI parts|解包 MIDI 声部|Descomprimir partes MIDI|Extrair partes MIDI|MIDI パートを展開|MIDI 파트 압축 해제
Decode audio|解码音频|Decodificar audio|Decodificar áudio|音声をデコード|오디오 디코딩
Detected chords|识别出的和弦|Acordes detectados|Acordes detectados|検出されたコード|감지된 코드
Detect chords|识别和弦|Detectar acordes|Detectar acordes|コードを検出|코드 감지
Audition position|试听位置|Posición de escucha|Posição de audição|試聴位置|미리 듣기 위치
Add audio containing chords to the timeline first.|请先在时间线中放入包含和声的音频。|Añade primero audio con acordes a la línea de tiempo.|Adicione primeiro áudio com acordes à linha do tempo.|先に和声を含む音声をタイムラインに追加してください。|먼저 코드가 포함된 오디오를 타임라인에 추가하세요.
Add an audio clip to the timeline first.|请先在时间线中放入音频片段。|Añade primero un clip de audio a la línea de tiempo.|Adicione primeiro um clipe de áudio à linha do tempo.|先にオーディオクリップをタイムラインに追加してください。|먼저 타임라인에 오디오 클립을 추가하세요.
No reference audio overlaps the selected time range.|所选时间范围内没有可用的参考音频。|No hay audio de referencia en el intervalo seleccionado.|Não há áudio de referência no intervalo selecionado.|選択範囲に重なる参照音声がありません。|선택한 시간 범위에 겹치는 참조 오디오가 없습니다.
Selected time range: {0}–{1}|所选时间范围：{0}–{1}|Intervalo seleccionado: {0}–{1}|Intervalo selecionado: {0}–{1}|選択範囲：{0}〜{1}|선택한 시간 범위: {0}–{1}
Open a project first|请先打开工程|Abre primero un proyecto|Abra um projeto primeiro|先にプロジェクトを開いてください|먼저 프로젝트를 여세요
Stop recording before calibrating tempo.|请先结束录音，再校准速度。|Detén la grabación antes de ajustar el tempo.|Pare a gravação antes de ajustar o andamento.|テンポ補正の前に録音を停止してください。|템포 보정 전에 녹음을 중지하세요.
Include tempo anchors at both ends of the selection.|请提供包含选区两端的速度锚点。|Incluye puntos de tempo en ambos extremos de la selección.|Inclua âncoras de andamento nas duas extremidades da seleção.|選択範囲の両端にテンポアンカーが必要です。|선택 범위 양끝에 템포 앵커가 필요합니다.
Request local analysis|请求本地分析|Solicitar análisis local|Solicitar análise local|ローカル解析を要求|로컬 분석 요청
Select a clip or track containing audio.|请选中含音频的片段或轨道。|Selecciona un clip o una pista con audio.|Selecione um clipe ou uma faixa com áudio.|音声を含むクリップまたはトラックを選択してください。|오디오가 있는 클립 또는 트랙을 선택하세요.
Select valid reference audio.|请选择有效的参考音频。|Selecciona audio de referencia válido.|Selecione um áudio de referência válido.|有効な参照音声を選択してください。|유효한 참조 오디오를 선택하세요.
Read notes and track data from each MIDI part.|读取各声部的 MIDI 音符和轨道信息。|Leer notas y datos de pista de cada parte MIDI.|Ler notas e dados de faixa de cada parte MIDI.|各 MIDI パートの音符とトラック情報を読み取ります。|각 MIDI 파트의 음표와 트랙 정보를 읽습니다.
Read selected audio|读取选区音频|Leer el audio seleccionado|Ler o áudio selecionado|選択音声を読み込む|선택한 오디오 읽기
Key and key signature|调性与调号|Tonalidad y armadura|Tonalidade e armadura|調と調号|조성과 조표
Key undetermined|调性未确定|Tonalidad indeterminada|Tonalidade indeterminada|調は未確定|조성 미확정
No audio clips to transcribe on this track.|轨道上没有可转录的音频片段。|Esta pista no contiene clips de audio que transcribir.|Esta faixa não contém clipes de áudio para transcrever.|このトラックには採譜できる音声がありません。|이 트랙에 변환할 오디오 클립이 없습니다.
Transcribe instruments and notes|转录乐器与音符|Transcribir instrumentos y notas|Transcrever instrumentos e notas|楽器と音符を採譜|악기와 음표 변환
Invalid transcription time range.|转录返回了无效的时间范围。|Rango de transcripción no válido.|Intervalo de transcrição inválido.|採譜の時間範囲が無効です。|변환 시간 범위가 잘못되었습니다.
Invalid note in transcription.|转录返回了无效的音符。|Nota no válida en la transcripción.|Nota inválida na transcrição.|採譜データに無効な音符があります。|변환 결과에 잘못된 음표가 있습니다.
Invalid MIDI track in transcription.|转录返回了无效的音符轨。|Pista MIDI no válida en la transcripción.|Faixa MIDI inválida na transcrição.|採譜データに無効な MIDI トラックがあります。|변환 결과에 잘못된 MIDI 트랙이 있습니다.
Load model|载入模型|Cargar modelo|Carregar modelo|モデルを読み込む|모델 로드
No clear chords were detected in this audio.|这段音频没有检测到清晰的和弦。|No se detectaron acordes claros en este audio.|Não foram detectados acordes claros neste áudio.|明瞭なコードは検出されませんでした。|이 오디오에서 뚜렷한 코드가 감지되지 않았습니다.
No notes were detected in this audio.|这段音频没有识别到可写入的音符。|No se detectaron notas en este audio.|Não foram detectadas notas neste áudio.|この音声から音符が検出されませんでした。|이 오디오에서 음표가 감지되지 않았습니다.
In progress|进行中|En curso|Em andamento|進行中|진행 중
The selected audio clips changed.|选中的音频片段已变化。|Los clips de audio seleccionados han cambiado.|Os clipes de áudio selecionados mudaram.|選択したクリップが変わりました。|선택한 오디오 클립이 변경되었습니다.
Some selected audio files are unavailable.|选区中有不可用的音频文件。|Hay archivos de audio no disponibles en la selección.|Alguns arquivos de áudio da seleção estão indisponíveis.|選択範囲に利用できない音声ファイルがあります。|선택 범위에 사용할 수 없는 오디오 파일이 있습니다.
Meter changes are too close to preserve the existing bar positions.|选区拍号边界与已有小节过近，无法保留原有拍号位置。|Los cambios de compás están demasiado cerca para conservar las posiciones actuales.|As mudanças de compasso estão próximas demais para manter as posições existentes.|拍子変更が近すぎて元の小節位置を保てません。|박자표 변경 지점이 너무 가까워 기존 마디 위치를 유지할 수 없습니다.
Tempo / Chords|速度 / 和声|Tempo / Acordes|Andamento / Acordes|テンポ / コード|템포 / 코드
Tempo and meter analysis|速度与拍号分析|Análisis de tempo y compás|Análise de andamento e compasso|テンポ・拍子解析|템포 및 박자표 분석
Tempo detection|速度侦测|Detección de tempo|Detecção de andamento|テンポ検出|템포 감지
Tempo detection and chord analysis|速度侦测与和声分析|Detección de tempo y análisis de acordes|Detecção de andamento e análise de acordes|テンポ検出とコード解析|템포 감지 및 코드 분석
Tempo and meter will be written to the project. MIDI in this range will follow the new tempo.|速度和拍号写入工程轨，同一时段的 MIDI 会跟随新速度。|Se escribirán el tempo y el compás en el proyecto. El MIDI del rango seguirá el nuevo tempo.|O andamento e o compasso serão gravados no projeto. O MIDI do intervalo seguirá o novo andamento.|プロジェクトにテンポと拍子を書き込みます。範囲内の MIDI は新しいテンポに従います。|프로젝트에 템포와 박자표를 기록합니다. 범위 내 MIDI는 새 템포를 따릅니다.
Tempo anchors must increase strictly and have unique tick positions.|速度锚点必须严格递增且具有唯一 PPQ。|Los puntos de tempo deben avanzar y tener posiciones únicas.|As âncoras de andamento devem crescer e ter posições únicas.|テンポアンカーは昇順でティック位置が重複しないようにしてください。|템포 앵커는 오름차순이어야 하며 틱 위치가 중복될 수 없습니다.
Some clips are outside the selected range.|部分片段在所选范围以外。|Hay clips fuera de la selección.|Alguns clipes estão fora da seleção.|一部のクリップが選択範囲外にあります。|일부 클립이 선택 범위 밖에 있습니다.
Apply calibration in the original project's editing transaction.|需要在原工程的同步编辑事务中应用校准。|Aplica el ajuste en la transacción de edición del proyecto original.|Aplique o ajuste na transação de edição do projeto original.|元プロジェクトの編集トランザクション内で補正を適用してください。|원래 프로젝트의 편집 트랜잭션에서 보정을 적용하세요.
Track|音轨|Pista|Faixa|トラック|트랙
The audio, tempo or meter changed. Close the panel and analyze again.|音频、速度或拍号已变化。请关闭面板后重新分析。|Cambió el audio, el tempo o el compás. Cierra el panel y repite el análisis.|O áudio, o andamento ou o compasso mudou. Feche o painel e repita a análise.|音声、テンポまたは拍子が変わりました。パネルを閉じて再度解析してください。|오디오, 템포 또는 박자표가 바뀌었습니다. 패널을 닫고 다시 분석하세요.
Audio analysis|音频分析|Análisis de audio|Análise de áudio|オーディオ解析|오디오 분석
Audio to MIDI|音频转 MIDI|Audio a MIDI|Áudio para MIDI|音声を MIDI に変換|오디오를 MIDI로
Audio to MIDI (Dettato · Fast)|音频转 MIDI（Dettato · 快速）|Audio a MIDI (Dettato · rápido)|Áudio para MIDI (Dettato · rápido)|音声を MIDI に変換（Dettato · 高速）|오디오를 MIDI로(Dettato · 고속)
{0} · {1} clips|{0} · {1} 个片段|{0} · {1} clips|{0} · {1} clipes|{0} · {1} クリップ|{0} · 클립 {1}개
{0} minor|{0} 小调|{0} menor|{0} menor|{0} 短調|{0}단조
{0} major|{0} 大调|{0} mayor|{0} maior|{0} 長調|{0}장조
{0} sharps|{0} 个升号|{0} sostenidos|{0} sustenidos|シャープ{0}個|올림표 {0}개
1 sharp|1 个升号|1 sostenido|1 sustenido|シャープ1個|올림표 1개
{0} flats|{0} 个降号|{0} bemoles|{0} bemóis|フラット{0}個|내림표 {0}개
1 flat|1 个降号|1 bemol|1 bemol|フラット1個|내림표 1개
Key model: {0}|调性模型：{0}|Modelo de tonalidad: {0}|Modelo de tonalidade: {0}|調の推定モデル：{0}|조성 모델: {0}
Dominant-to-tonic resolutions: {0}|属和弦到主和弦的解决：{0} 次|Resoluciones de dominante a tónica: {0}|Resoluções da dominante para a tônica: {0}|属和音から主和音への解決：{0} 回|딸림화음에서 으뜸화음으로 해결: {0}회
Show all sections ({0})|显示全部区段（{0}）|Ver todas las secciones ({0})|Mostrar todas as seções ({0})|全区間を表示（{0}）|모든 구간 표시({0})
Key: {0} · Signature: {1}|主调：{0} · 调号：{1}|Tonalidad: {0} · Armadura: {1}|Tonalidade: {0} · Armadura: {1}|主調：{0} · 調号：{1}|조성: {0} · 조표: {1}
Chord segments: {0}|和弦区段：{0}|Segmentos de acordes: {0}|Segmentos de acordes: {0}|コード区間：{0}|코드 구간: {0}
Replace chord markers from {0} to {1}. You can undo this.|将替换 {0} 至 {1} 的和声标记，可撤销。|Reemplazar los marcadores de acordes entre {0} y {1}. Se puede deshacer.|Substituir os marcadores de acordes entre {0} e {1}. É possível desfazer.|{0}～{1} のコードマーカーを置き換えます。取り消しできます。|{0}~{1}의 코드 마커를 교체합니다. 실행 취소할 수 있습니다.
Write chord markers from {0} to {1}. You can undo this.|将写入 {0} 至 {1} 的和声标记，可撤销。|Escribir marcadores de acordes entre {0} y {1}. Se puede deshacer.|Gravar marcadores de acordes entre {0} e {1}. É possível desfazer.|{0}～{1} にコードマーカーを書き込みます。取り消しできます。|{0}~{1}에 코드 마커를 기록합니다. 실행 취소할 수 있습니다.
Analysis service unavailable (HTTP {0})|分析服务不可用（HTTP {0}）|Servicio de análisis no disponible (HTTP {0})|Serviço de análise indisponível (HTTP {0})|解析サービスを利用できません（HTTP {0}）|분석 서비스를 사용할 수 없습니다(HTTP {0})
Transcribing part {0} / {1}|正在转录声部 {0} / {1}|Transcribiendo parte {0} / {1}|Transcrevendo parte {0} / {1}|パートを採譜中 {0} / {1}|파트 변환 중 {0} / {1}
Processed {0} / {1} model windows|已处理 {0} / {1} 个模型窗口|Ventanas de análisis procesadas: {0} / {1}|Janelas de análise processadas: {0} / {1}|処理済みモデル窓：{0} / {1}|처리한 모델 윈도: {0} / {1}
Duration: {0} s · Onsets: {1}|时长：{0} 秒 · 起音：{1}|Duración: {0} s · Ataques: {1}|Duração: {0} s · Ataques: {1}|長さ：{0} 秒 · 発音数：{1}|길이: {0}초 · 어택: {1}
Could not load tempo model.|无法载入速度模型。|No se pudo cargar el modelo de tempo.|Não foi possível carregar o modelo de andamento.|テンポモデルを読み込めませんでした。|템포 모델을 로드할 수 없습니다.
Tempo detection failed.|速度侦测失败。|Falló la detección de tempo.|Falha ao detectar o andamento.|テンポを検出できませんでした。|템포 감지에 실패했습니다.
Downloading tempo model|正在下载速度模型|Descargando el modelo de tempo|Baixando o modelo de andamento|テンポモデルをダウンロード中|템포 모델 다운로드 중
{0}, one-time download|{0}，仅需下载一次|{0}, descarga única|{0}, download único|{0}、初回のみ|{0}, 최초 한 번만 다운로드
Detecting tempo: {0}|正在侦测速度：{0}|Detectando tempo: {0}|Detectando andamento: {0}|テンポを検出中：{0}|템포 감지 중: {0}
Audition failed: {0}|试听失败：{0}|Error de escucha: {0}|Falha na audição: {0}|試聴に失敗しました：{0}|미리 듣기 실패: {0}
Could not prepare preview: {0}|准备试听失败：{0}|No se pudo preparar la escucha: {0}|Falha ao preparar a audição: {0}|試聴を準備できません：{0}|미리 듣기 준비 실패: {0}
Could not apply: {0}|应用失败：{0}|No se pudo aplicar: {0}|Falha ao aplicar: {0}|適用できません：{0}|적용 실패: {0}
{0} (manual)|{0}（手动）|{0} (manual)|{0} (manual)|{0}（手動）|{0}(수동)
Beats: {0}|拍点：{0}|Pulsos: {0}|Batidas: {0}|拍数：{0}|박: {0}
Downbeats: {0}|重拍：{0}|Primeros tiempos: {0}|Primeiros tempos: {0}|小節の頭：{0}|마디 첫 박: {0}
Retained {0} s of lead-in. Listen to the first beat against the bar line.|保留了约 {0} 秒的引子。试听时请留意第一拍和小节线。|Se conservan {0} s de introducción. Compara el primer pulso con la barra de compás.|Foram mantidos {0} s de introdução. Compare a primeira batida com a barra de compasso.|冒頭の {0} 秒を残しました。最初の拍と小節線の位置を確認してください。|도입부 {0}초를 유지했습니다. 첫 박과 마디선 위치를 확인하세요.
{0} · Original tempo|{0} · 保留原速|{0} · Tempo original|{0} · Andamento original|{0} · 元のテンポ|{0} · 원래 템포
{0} · Calibration reference|{0} · 校准参考|{0} · Referencia de ajuste|{0} · Referência de ajuste|{0} · 補正の参照|{0} · 보정 참조
Missing file in MIDI archive: {0}|分轨包缺少文件：{0}|Falta un archivo en el paquete MIDI: {0}|Arquivo ausente no pacote MIDI: {0}|MIDI アーカイブにファイルがありません：{0}|MIDI 압축 파일에 없는 파일: {0}
MIDI note count mismatch: {0}|MIDI 音符数量不一致：{0}|El número de notas MIDI no coincide: {0}|Contagem de notas MIDI divergente: {0}|MIDI 音符数が一致しません：{0}|MIDI 음표 수 불일치: {0}
MIDI notes outside source clip: {0}|MIDI 音符超出原音频片段：{0}|Notas MIDI fuera del clip de origen: {0}|Notas MIDI fora do clipe de origem: {0}|元クリップ外の MIDI 音符：{0}|원본 클립 범위 밖의 MIDI 음표: {0}
Request failed (HTTP {0})|请求失败（HTTP {0}）|La solicitud falló (HTTP {0})|Falha na solicitação (HTTP {0})|リクエスト失敗（HTTP {0}）|요청 실패(HTTP {0})
Download failed: {0}|下载失败：{0}|Error de descarga: {0}|Falha no download: {0}|ダウンロード失敗：{0}|다운로드 실패: {0}
Unpacked {0} MIDI parts from “{1}”. Each gets a new track starting at {2} s, aligned with the audio.|已从「{1}」解包出 {0} 个 MIDI 声部。每个声部单独建轨，与原音频起点 {2} 秒对齐。|Se extrajeron {0} partes MIDI de «{1}». Cada una irá a una pista nueva en {2} s, alineada con el audio.|Foram extraídas {0} partes MIDI de “{1}”. Cada uma vai para uma nova faixa em {2} s, alinhada ao áudio.|「{1}」から {0} 個の MIDI パートを展開しました。各パートを別トラックに置き、原音の開始位置 {2} 秒に合わせます。|‘{1}’에서 MIDI 파트 {0}개를 추출했습니다. 각 파트를 별도 트랙에 배치하고 원본 시작 위치 {2}초에 맞춥니다.
{0} · Notes: {1}|{0} · 音符：{1}|{0} · Notas: {1}|{0} · Notas: {1}|{0} · 音符数：{1}|{0} · 음표: {1}
Import cancelled. {0} MIDI files are available to download or import again.|已取消导入。{0} 个 MIDI 文件可下载或重新导入。|Importación cancelada. Puedes descargar o volver a importar {0} archivos MIDI.|Importação cancelada. Você pode baixar ou importar novamente {0} arquivos MIDI.|読み込みをキャンセルしました。{0} 個の MIDI ファイルをダウンロードまたは再読み込みできます。|가져오기를 취소했습니다. MIDI 파일 {0}개를 다운로드하거나 다시 가져올 수 있습니다.
Missing MIDI preset {0}|音源中缺少 MIDI 音色 {0}|Falta el sonido MIDI {0}|Timbre MIDI {0} ausente|MIDI 音色 {0} がありません|MIDI 프리셋 {0} 없음
Reading “{0}” from the project…|正在从工程读取「{0}」的音频…|Leyendo «{0}» del proyecto…|Lendo “{0}” do projeto…|プロジェクトから「{0}」を読み込み中…|프로젝트에서 ‘{0}’ 읽는 중…
Separating and transcribing instruments in “{0}”…|正在分离并转录「{0}」的乐器…|Separando y transcribiendo los instrumentos de «{0}»…|Separando e transcrevendo os instrumentos de “{0}”…|「{0}」の楽器を分離して採譜中…|‘{0}’의 악기를 분리하고 변환하는 중…
Dettato is transcribing instruments and notes in “{0}”…|Dettato 正在识别「{0}」的乐器和音符…|Dettato está transcribiendo los instrumentos y las notas de «{0}»…|O Dettato está transcrevendo instrumentos e notas de “{0}”…|Dettato が「{0}」の楽器と音符を採譜中…|Dettato가 ‘{0}’의 악기와 음표를 변환하는 중…
MIDI parts: {0} · Notes: {1}|MIDI 声部：{0} · 音符：{1}|Partes MIDI: {0} · Notas: {1}|Partes MIDI: {0} · Notas: {1}|MIDI パート：{0} · 音符数：{1}|MIDI 파트: {0} · 음표: {1}
Imported {0} MIDI tracks aligned with “{1}”.|已导入 {0} 条 MIDI 轨，与「{1}」起点对齐。|Se importaron {0} pistas MIDI alineadas con «{1}».|Foram importadas {0} faixas MIDI alinhadas a “{1}”.|「{1}」の開始位置に合わせて MIDI トラックを {0} 本読み込みました。|‘{1}’의 시작점에 맞춰 MIDI 트랙 {0}개를 가져왔습니다.
Transcription failed: {0}|转录失败：{0}|Error de transcripción: {0}|Falha na transcrição: {0}|採譜に失敗しました：{0}|변환 실패: {0}
48 kHz · 32-bit float · stereo|48 kHz · 32 位浮点 · 立体声|48 kHz · coma flotante de 32 bits · estéreo|48 kHz · ponto flutuante de 32 bits · estéreo|48 kHz · 32 ビット浮動小数点 · ステレオ|48 kHz · 32비트 부동소수점 · 스테레오
Finish recording before exporting.|请先停止录音，再导出。|Detén la grabación antes de exportar.|Pare a gravação antes de exportar.|録音を停止してから書き出してください。|녹음을 중지한 후 내보내세요.
Open a project before exporting.|请先打开工程，再导出。|Abre un proyecto antes de exportar.|Abra um projeto antes de exportar.|プロジェクトを開いてから書き出してください。|프로젝트를 연 후 내보내세요.
Select a work area with an end after its start.|请选择结束位置晚于起点的工作区。|Selecciona un área de trabajo cuyo final sea posterior al inicio.|Selecione uma área de trabalho cujo fim seja posterior ao início.|終了位置が開始位置より後になるように作業範囲を選択してください。|종료 지점이 시작 지점보다 뒤인 작업 영역을 선택하세요.
This work area exceeds the WAV file size limit.|工作区超出 WAV 文件大小上限。|Esta área de trabajo supera el límite de tamaño del archivo WAV.|Esta área de trabalho excede o limite de tamanho do arquivo WAV.|作業範囲が WAV ファイルのサイズ上限を超えています。|작업 영역이 WAV 파일 크기 한도를 초과합니다.
Add an audio or MIDI track to export stems.|请添加音频或 MIDI 轨道后再导出分轨。|Añade una pista de audio o MIDI para exportar las pistas por separado.|Adicione uma faixa de áudio ou MIDI para exportar as faixas separadas.|個別トラックを書き出すにはオーディオまたは MIDI トラックを追加してください。|개별 트랙을 내보내려면 오디오 또는 MIDI 트랙을 추가하세요.
The stems exceed the 4 GB ZIP limit. Shorten the work area and export again.|分轨超过 ZIP 的 4 GB 上限。请缩短工作区后重新导出。|Las pistas superan el límite ZIP de 4 GB. Acorta el área de trabajo y vuelve a exportar.|As faixas excedem o limite ZIP de 4 GB. Encurte a área de trabalho e exporte novamente.|個別トラックが ZIP の上限 4 GB を超えています。作業範囲を短くして書き出し直してください。|개별 트랙이 ZIP 한도인 4 GB를 초과합니다. 작업 영역을 줄여 다시 내보내세요.
WAV export failed: {0}|WAV 导出失败：{0}|Error al exportar el WAV: {0}|Falha ao exportar WAV: {0}|WAV の書き出しに失敗しました：{0}|WAV 내보내기 실패: {0}
Stems|分轨|Pistas separadas|Faixas separadas|個別トラック|개별 트랙
`.trim()].join('\n')


export const analysisTaskMessages = `
Uploading reference audio|正在上传参考音频|Subiendo audio de referencia|Enviando áudio de referência|リファレンス音声をアップロード中|참조 오디오 업로드 중
Submitting analysis task|正在提交分析任务|Enviando tarea de análisis|Enviando tarefa de análise|解析タスクを送信中|분석 작업 제출 중
Queued|排队中|En cola|Na fila|待機中|대기 중
Fetching audio|正在读取音频|Leyendo audio|Lendo áudio|音声を取得中|오디오 읽는 중
Server analysis|服务端分析|Análisis en servidor|Análise no servidor|サーバー解析|서버 분석
Analysis progress|分析进度|Progreso del análisis|Progresso da análise|解析の進行状況|분석 진행 상황
Last analysis|上次分析|Último análisis|Última análise|前回の解析|마지막 분석
Analyzing key and chords…|正在分析调性与和声…|Analizando tonalidad y acordes…|Analisando tonalidade e acordes…|調性とコードを解析中…|조성과 코드 분석 중…
Queue position: {0}|排队位置：{0}|Posición en cola: {0}|Posição na fila: {0}|待機順：{0}|대기 순서: {0}
No matching sound. Download MIDI or install a matching SoundFont before importing.|缺少匹配音色。可先下载 MIDI，安装对应 SoundFont 后再导入。|No hay sonido compatible. Descarga el MIDI o instala un SoundFont compatible.|Sem timbre correspondente. Baixe o MIDI ou instale um SoundFont compatível.|対応音色がありません。MIDIをダウンロードするかSoundFontを導入してください。|일치하는 음색이 없습니다. MIDI를 다운로드하거나 SoundFont를 설치하세요.
This audio analysis is not available.|当前音频分析服务不可用。|Este análisis no está disponible.|Esta análise não está disponível.|音声解析は現在利用できません。|현재 오디오 분석을 사용할 수 없습니다.
No tempo was detected.|未检测到速度。|No se detectó tempo.|Nenhum andamento detectado.|テンポを検出できませんでした。|템포를 감지하지 못했습니다.
Audio analysis failed: {0}|音频分析失败：{0}|Error de análisis: {0}|Falha na análise: {0}|音声解析に失敗しました：{0}|오디오 분석 실패: {0}
Upload audio to separate drums, bass, other and vocals.|上传音频，分离为鼓、贝斯、其他和人声四轨。|Sube audio para separar batería, bajo, otros y voz.|Envie áudio para separar bateria, baixo, outros e voz.|音声をアップロードしてドラム・ベース・その他・ボーカルに分離します。|오디오를 업로드해 드럼, 베이스, 기타, 보컬로 분리합니다.
Separate|分离|Separar|Separar|分離|분리
Importing stems…|正在导入分轨…|Importando pistas…|Importando faixas…|ステムを読み込み中…|분리 트랙 가져오는 중…
`.trim()
