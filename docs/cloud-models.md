# NOCTALITH のクラウドモデル比較

2026年12月5日時点で確認できたモデルカタログをもとに記載しています。日本語の会話、成人キャラクター同士の恋愛描写、JSON 形式の安定性は、各社 API を使った実測前です。

## NOCTALITH から使える DeepInfra のモデル

| モデル | DeepInfra のモデル ID | 入力 / 出力（100万トークンあたりの参考価格） |
| --- | --- | --- |
| DeepSeek V4.1 Flash（初期設定） | `deepseek-ai/DeepSeek-V4.1-Flash` | $0.14 / $0.42 |
| DeepSeek V4 Pro | `deepseek-ai/DeepSeek-V4-Pro` | $1.30 / $2.60 |
| DeepSeek V3.2 | `deepseek-ai/DeepSeek-V3.2` | $0.26 / $0.38 |
| Qwen3 235B Instruct | `Qwen/Qwen3-235B-A22B-Instruct-2507` | $0.09 / $0.55 |
| Mistral Small 3.2 | `mistralai/Mistral-Small-3.2-24B-Instruct-2506` | $0.075 / $0.20 |
| Kimi K2.6 | `moonshotai/Kimi-K2.6` | $0.75 / $3.50 |

表は標準料金かつキャッシュ割引なしでの参考価格です。入力3,000・出力450トークン、1ドル155円なら、生成1回で Flash は約0.09円、Pro は約0.79円です。Thinking や再生成で使用トークンが増えると料金も増えます。新規キャラの設定や画像の生成には別の API リクエストが発生します。最新の価格は DeepInfra のモデルページで確認してください。[DeepInfra モデル一覧](https://deepinfra.com/models) · [参照したカタログ](https://github.com/anomalyco/models.dev/tree/dev/providers/deepinfra/models)

## NOCTALITH から使える Chutes のモデル

| モデル | Chutes のモデル ID | 入力 / 出力（100万トークンあたりの参考価格） |
| --- | --- | --- |
| DeepSeek V4.1 Flash UNCENSORED | `dealignai/DeepSeek-V4.1-Flash-1017-UNCENSORED-TEE` | $0.25 / $1.07 |
| GLM 5.3 Flash UNCENSORED | `dealignai/GLM-5.3-Flash-UNCENSORED-TEE` | $0.12 / $0.45 |
| Qwen3.8 27B Uncensored | `orcarouter/Qwen3.8-27B-Uncensored-TEE` | $0.039 / $1.25 |
| Gemma 4 31B Heretic | `coder3101/gemma-4-31B-it-heretic-TEE` | $0.12 / $0.37 |
| Inkling 2 Mini Uncensored | `OpenUncensored/Inkling-2-Mini-Uncensored-TEE` | $0.10 / $0.40 |
| DeepSeek V4.1 Flash 1017（比較用） | `deepseek-ai/DeepSeek-V4.1-Flash-1017-TEE` | $0.25 / $1.07 |

Chutes の2026年11月30日版カタログに基づく参考価格です。モデル名の UNCENSORED や Heretic は配信モデル・調整版の名称です。具体的な描写への応答や文章品質はモデルと入力によって変わります。まずは Chutes の DeepSeek V4.1 Flash 1017 と、同じ系統の UNCENSORED 版を同一条件で比較できます。ほかのモデルは、モデル選択画面の「モデルIDを入力」で指定できます。直接入力したモデルには、プロンプトでNOCTALITH用のJSONを指示します。[現在のカタログ](https://llm.chutes.ai/v1/models) · [参照した料金と機能](https://github.com/anomalyco/models.dev/tree/dev/providers/chutes/models)

## OpenRouter の比較候補

- **Cydonia 24B v4.1** (`thedrummer/cydonia-24b-v4.1`)。創作・ロールプレイ向けのモデルです。成人同士の親密な場面を含む物語で、台詞や地の文に変化が出るか試す第一候補です。参考価格は入力 $0.30、出力 $0.50／100万トークンです。[OpenRouter モデルページ](https://openrouter.ai/thedrummer/cydonia-24b-v4.1) · [カタログ情報](https://github.com/anomalyco/models.dev/blob/dev/providers/openrouter/models/thedrummer/cydonia-24b-v4.1.toml)
- **Dolphin Mistral 24B Venice Edition** (`cognitivecomputations/dolphin-mistral-24b-venice-edition`)。幅広い入力への応答を重視したモデルです。成人向け創作での応答のしやすさと、日本語の口調を維持できるかを併せて試す候補です。参考価格は入力 $0.20、出力 $0.90／100万トークンです。[OpenRouter モデルページ](https://openrouter.ai/cognitivecomputations/dolphin-mistral-24b-venice-edition) · [カタログ情報](https://github.com/anomalyco/models.dev/blob/dev/providers/openrouter/models/cognitivecomputations/dolphin-mistral-24b-venice-edition.toml)

OpenRouter ではモデルの配信事業者によって利用条件、データの取り扱い、対応する API 機能が変わることがあります。モデルカタログでは Cydonia に構造化出力の対応が記載されています。Dolphin を組み込む場合は、NOCTALITH が読み取れる JSON を安定して返せるか確認が必要です。成人向けの内容への応答可否も実際の配信先と入力に依存します。[OpenRouter の配信先選択](https://openrouter.ai/docs/guides/routing/provider-selection)

## 利用手順

- **DeepInfra** の管理画面で API キーを発行し、PC 上の `.env.local` に `DEEPINFRA_API_KEY` を設定します。Windows での設定と起動は [NOCTALITH の README](../README.md#deepinfra-の設定と起動windows) を参照してください。[DeepInfra の API ガイド](https://docs.deepinfra.com/quickstart)
- **Chutes** の管理画面で API キーを発行し、`.env.local` に `CHUTES_API_KEY` を設定します。起動後、モデル選択画面で接続先に Chutes を指定します。[Windows での設定手順](../README.md#chutes-で会話を生成するwindows)
- **OpenRouter** はアカウントを作り、Credits で残高を追加します。モデルページの指示に沿ってブラウザや API で試せます。API を使う場合は Keys で別のキーを発行します。NOCTALITH に追加する場合は、接続先と JSON 形式の対応を検証する実装が別途必要です。[Credits](https://openrouter.ai/credits) · [Keys](https://openrouter.ai/settings/keys)

比較時は、同じキャラ設定と会話履歴で「ヤミ、どうした？」のような短い質問、会話相手の交代、成人同士の合意のある親密な場面をそれぞれ試します。直近の入力への応答、話者・一人称の一致、言い換えによる反復の少なさ、JSON の成功率を見れば、実際のプレイに近い条件で比較できます。
