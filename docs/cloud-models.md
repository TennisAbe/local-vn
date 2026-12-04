# NOCTALITH のクラウドモデル比較

2026年12月4日時点で確認できたモデルカタログをもとに、候補を選びました。日本語の会話、成人キャラクター同士の恋愛描写、JSON 形式の安定性は、各社 API を使った実測前です。

## NOCTALITH から使えるモデル

| モデル | 用途 | 入力 / 出力（100万トークンあたりの参考価格） |
| --- | --- | --- |
| DeepSeek V4.1 Flash | 初期設定。普段の会話を試しやすい低単価のモデル | $0.15 / $0.60 |
| DeepSeek V4 Pro | Flash で話者や場面のつながりが崩れる場合の比較候補 | $0.66 / $1.98 |

表はオフピーク・キャッシュなしの参考価格です。ピーク時間帯、キャッシュ、Thinking によって実際の料金は変わります。最新の料金、チャージ額、支払い方法は公式ページで確認してください。[DeepSeek 公式料金表](https://api-docs.deepseek.com/quick_start/pricing) · [Flash のカタログ情報](https://github.com/anomalyco/models.dev/blob/dev/providers/deepseek/models/deepseek-flash.toml) · [Pro のカタログ情報](https://github.com/anomalyco/models.dev/blob/dev/providers/deepseek/models/deepseek-v4-pro.toml)

## DeepSeek 以外の比較候補

- **Cydonia 24B v4.1** (`thedrummer/cydonia-24b-v4.1`)。創作・ロールプレイ向けのモデルです。成人同士の親密な場面を含む物語で、台詞や地の文に変化が出るか試す第一候補です。参考価格は入力 $0.30、出力 $0.50／100万トークンです。[OpenRouter モデルページ](https://openrouter.ai/thedrummer/cydonia-24b-v4.1) · [カタログ情報](https://github.com/anomalyco/models.dev/blob/dev/providers/openrouter/models/thedrummer/cydonia-24b-v4.1.toml)
- **Dolphin Mistral 24B Venice Edition** (`cognitivecomputations/dolphin-mistral-24b-venice-edition`)。幅広い入力への応答を重視したモデルです。成人向け創作での応答のしやすさと、日本語の口調を維持できるかを併せて試す候補です。参考価格は入力 $0.20、出力 $0.90／100万トークンです。[OpenRouter モデルページ](https://openrouter.ai/cognitivecomputations/dolphin-mistral-24b-venice-edition) · [カタログ情報](https://github.com/anomalyco/models.dev/blob/dev/providers/openrouter/models/cognitivecomputations/dolphin-mistral-24b-venice-edition.toml)

OpenRouter ではモデルの配信事業者によって利用条件、データの取り扱い、対応する API 機能が変わることがあります。モデルカタログでは Cydonia に構造化出力の対応が記載されています。Dolphin を組み込む場合は、NOCTALITH が読み取れる JSON を安定して返せるか確認が必要です。成人向けの内容への応答可否も実際の配信先と入力に依存します。[OpenRouter の配信先選択](https://openrouter.ai/docs/guides/routing/provider-selection)

## 利用手順

- **DeepSeek** は公式プラットフォームに登録し、API 用の残高をチャージしてキーを発行します。Windows での設定と起動は [NOCTALITH の README](../README.md#deepseek-の契約と起動windows) を参照してください。
- **OpenRouter** はアカウントを作り、Credits で残高を追加します。モデルページの指示に沿ってブラウザや API で試せます。API を使う場合は Keys で別のキーを発行します。NOCTALITH に追加する場合は、接続先と JSON 形式の対応を検証する実装が別途必要です。[Credits](https://openrouter.ai/credits) · [Keys](https://openrouter.ai/settings/keys)

比較時は、同じキャラ設定と会話履歴で「ヤミ、どうした？」のような短い質問、会話相手の交代、成人同士の合意のある親密な場面をそれぞれ試します。直近の入力への応答、話者・一人称の一致、言い換えによる反復の少なさ、JSON の成功率を見れば、実際のプレイに近い条件で比較できます。
