// Mapping Catalog for Cheese Machine 75
// 写像カタログ: このアプリで起きている主要な情報変換を一覧で明示する
//
// 「写像」とは、ある世界の情報を別の世界の情報へ変換する責務を指す。
// このファイルは実行ロジックを持たず、どの変換がどこで行われるかを
// コードベースで追いやすくするための辞書として機能する。

/** 写像の記述子 */
export type MappingDescriptor = {
  /** 写像の識別子 (例: "M2") */
  id: string
  /** 写像の名前 */
  name: string
  /** 入力の意味ラベル */
  inputLabel: string
  /** 出力の意味ラベル */
  outputLabel: string
  /** この変換が何をしているかの説明 */
  description: string
  /** 主な実装箇所 */
  implementedIn: string
}

/**
 * Cheese Machine 75 の主要写像一覧
 *
 * Raw → Measured → Inferred → Revised の変換経路を明示する。
 * 各写像の実装は implementedIn に示したファイルで確認できる。
 */
export const OBSERVATION_MAPPINGS: MappingDescriptor[] = [
  {
    id: 'M1',
    name: 'DarkFramesToBaseline',
    inputLabel: 'Raw dark frames (lens covered)',
    outputLabel: 'BackgroundModel (hotPixelMask / unstablePixelMask)',
    description:
      'レンズを覆った連続フレームから、同じ座標で繰り返し光る画素を見つけて端末ごとのマスクを作る。' +
      ' 既知のアーティファクトを減らすためのもので、粒子由来の証明にはならない。',
    implementedIn: 'src/core/calibration/darkCalibration.ts',
  },
  {
    id: 'M2',
    name: 'EventToMeasured',
    inputLabel: 'Event (Raw image / frame features)',
    outputLabel: 'Measured (EventFeatures)',
    description:
      'カメラフレームや検出イベントの生データから、測定値 (brightness, linearity, noise など) を抽出する。' +
      ' Raw 層から Measured 層への変換。',
    implementedIn: 'src/core/observation/extractEventFeatures.ts',
  },
  {
    id: 'M3',
    name: 'FramesToTemporalEvidence',
    inputLabel: 'Measured (current frame) + previous frame of the session',
    outputLabel: 'Measured: TemporalEvidence (transientScore, recurrence)',
    description:
      '直前フレームとの差から「今だけ光ったか」を測る。静的な輝点・全体の明るさ変化・同じ場所の再発光を除外する。' +
      ' 差分は派生データであり Raw ではない。',
    implementedIn: 'src/core/session/sessionAnalyzer.ts',
  },
  {
    id: 'M4',
    name: 'MeasuredToNodes',
    inputLabel: 'Measured (EventFeatures) + ObservationContext',
    outputLabel: 'Inferred: Nodes (activatedNodes, bindings, liftedPatterns)',
    description:
      '測定値と観測コンテキストをもとに観測ノードを発火させ、バインディングとパターンを立てる。' +
      ' Measured 層から Inferred 層への変換。nodes / bindings / patterns は Inferred に属する。',
    implementedIn: 'src/core/runObservationPipeline.ts',
  },
  {
    id: 'M6',
    name: 'NodesToStateVector',
    inputLabel: 'Inferred: Nodes / Bindings / Patterns / Measured: Features',
    outputLabel: 'Inferred: ObservationStateVector',
    description:
      '発火したノード群・その関係・持ち上がったパターンと測定特徴量を束ねて、' +
      ' confidence / artifactRisk / claimStrength などの観測状態ベクトルへ写像する。' +
      ' 出力 (StateVector) は Inferred 層に属する。',
    implementedIn: 'src/core/observation/buildObservationStateVector.ts',
  },
  {
    id: 'M7',
    name: 'ArchiveToContext',
    inputLabel: 'Inferred: current event + Revised: past reviews',
    outputLabel: 'SimilarContext (artifact-leaning / conflicting / unresolved / recheck-leaning)',
    description:
      'アーカイブ内の類似 Crystal とそのレビューを文脈としてまとめる。慎重度を上げることはできるが、主張を強めることはない。',
    implementedIn: 'src/core/memory/similarCrystals.ts',
  },
  {
    id: 'M8',
    name: 'StateToCaution',
    inputLabel: 'Inferred: ObservationStateVector + activated nodes + SimilarContext',
    outputLabel: 'Inferred: ObservationHomeCheck (cautionUp / softenClaim / holdAsInteresting / keepAsStrongCandidate)',
    description:
      'パイプラインが出した状態ベクトルとノード情報から、観測主張の慎重度を判定する。' +
      ' 過剰な主張を防ぎ、測定の不確実性を適切に伝える層。出力 (HomeCheck) は Inferred 層に属する。',
    implementedIn: 'src/core/observation/buildObservationHomeCheck.ts',
  },
  {
    id: 'M10',
    name: 'PipelineToGuide',
    inputLabel: 'Inferred: ObservationPipelineResult + ObservationHomeCheck',
    outputLabel: 'Inferred: GuideBundle (quickGuide / deepGuide / bridgeGuide / cautionNotes)',
    description:
      'パイプライン結果とホームチェック結果をもとに、人間が読める解釈ガイドを生成する。' +
      ' 断定ではなく「測定・仮説・保留」を橋渡しする役割を担う。出力 (GuideBundle) は Inferred 層に属する。',
    implementedIn: 'src/core/guide/buildGuideText.ts',
  },
  {
    id: 'M11',
    name: 'LayersToCrystal',
    inputLabel: 'Raw (rawImageUri, sourceType) + Measured (features) + Inferred (pipelineResult, guideBundle, homeCheck)',
    outputLabel: 'ObservationCrystal (Raw + Measured + Inferred + Revised)',
    description:
      'Raw 画像 URI・Measured 特徴量・Inferred 推論結果（nodes/state/guide/homeCheck）・改訂履歴を一つの記録単位（Crystal）にまとめる。' +
      ' Crystal は単なる保存データではなく、複数の観測層を束ねた結晶化された記録。',
    implementedIn: 'src/core/buildObservationCrystal.ts',
  },
  {
    id: 'M12',
    name: 'ReviewToRevised',
    inputLabel: 'ObservationCrystal + UserReview',
    outputLabel: 'Revised: revisionHistory への追記',
    description:
      '人による後日の判断を Revised 層へ追記する。Raw / Measured / Inferred は書き換えない。',
    implementedIn: 'src/core/revision/review.ts',
  },
]

/** 写像 ID で写像記述子を取得するヘルパー */
export function getMappingById(id: string): MappingDescriptor | undefined {
  return OBSERVATION_MAPPINGS.find((m) => m.id === id)
}
