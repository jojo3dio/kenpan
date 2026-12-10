/**
 * KENPAN 共通フィードバック受け口  ver.2026-12-09
 * FUJIWARA PRINTING.inc
 *
 * ■ このファイルは全差し替え用です。
 *   Apps Script エディタで既存のコードを全選択して削除し、これを貼ってください。
 *   貼ったあと「デプロイ → デプロイを管理 → 編集（鉛筆）→ バージョン：新バージョン → デプロイ」
 *   を必ず行うこと。保存しただけでは Webアプリ（doPost）は古いままです。
 *
 * ■ 2026-12-09 の変更点（2026-09-25 版からの差分）
 *   1. 脚注照合（footnote_kenpan）を振り分け表に追加。「脚注照合」シートに書き込む
 *   ほかは 2026-09-25 版と同じ（版色チェンジの1行は 2026-11 に追記済みのものをそのまま含む）
 *
 * ■ 2026-09-25 の変更点（2026-09-14 版からの差分）
 *   1. スプレッドシートから報告者に返信できるようにした
 *      各シートに「対応状況／対応版／返信文／送信／返信日時」の列を足す。
 *      返信文を書いて「送信」にチェックを入れると、報告者のアドレスにメールが届く。
 *      送信元はこのスクリプトの持ち主（nakata@fujiwara-i.com）、返信先も同じ。
 *   2. email 列を追加した（ツール側で必須入力。@fujiwara-i.com のみ）
 *      GAS側でも同じドメインか確認し、それ以外には送らない。
 *   3. メニュー「KENPAN」を追加した
 *      ・返信文の雛形を入れる（選択中の行）
 *      ・返信の初期設定（最初に1回だけ）
 *   4. 週次レポートに「未対応」の件数を出すようにした（期間に関係なく累計）
 *   5. 同時に複数件届いたときに列の追加が衝突しないようロックを掛けた
 *   6. 返信を送ると対応状況が自動で「対応済」になる
 *      （未対応・対応中・空欄のときだけ。「見送り」「対応不要」はそのまま）
 *
 * ■ 初回だけやること
 *   1. これを貼って保存し、Webアプリを新バージョンでデプロイ
 *   2. スプレッドシートを再読み込み → メニュー「KENPAN → 返信の初期設定」を実行
 *      （承認ダイアログが出たら許可。メール送信とトリガー作成の権限です）
 *   3. 「KENPAN → テスト返信を自分に送る」で nakata@ に1通届けば完了
 *
 * ■ ツール側は未改訂でも動く。email が空の行は返信できないだけ。
 */

/* ============ 設定 ============ */

/** 保存先スプレッドシートのID。空にするとこのスクリプトのコンテナを使う */
var SHEET_ID = '';

/** 画像の保存先フォルダ名（無ければ自動で作る） */
var IMAGE_FOLDER = 'KENPANフィードバック画像';

/** tool が空だったときの保存先 */
var DEFAULT_TOOL = 'pdf_diff';

/**
 * シート名の振り分け表。
 *   左 = ツールが送ってくる名前 ／ 右 = 実際に書き込むシート名
 */
var SHEET_NAMES = {
  pdf_diff:          '下版差分チェッカー',
  feedback:          '下版差分チェッカー',   // 旧スクリプト時代の保存先
  toc_kenpan:        '目次整合検版',
  tombo_kenpan:      'トンボ検版',
  nombre_kenpan:     'ノンブル検版',
  isbn_kenpan:       'ISBN検版',
  bookmark_kenpan:   'しおり追加',
  nodo_shiro:        'ノド側の白',
  hanshoku_kenpan:   '版色チェンジ',
  footnote_kenpan:   '脚注照合',

  // ── 以下は保険。古い配布版が別名で送ってきても合流させる ──
  feedback_toc:      '目次整合検版',
  feedback_tombo:    'トンボ検版',
  feedback_nombre:   'ノンブル検版',
  feedback_isbn:     'ISBN検版',
  feedback_bookmark: 'しおり追加',
  feedback_nodo:     'ノド側の白'
};

/** 返信・対応管理の列（2026-09-25 追加）。reporter / email のすぐ右に並べる */
var REPLY_COLS = ['対応状況', '対応版', '返信文', '送信', '返信日時'];

/** 対応状況の選択肢 */
var STATUS_LIST = ['未対応', '対応中', '対応済', '見送り', '対応不要'];

/** 「正しかった」報告は返信不要なので、最初から「対応不要」にする */
var NO_ACTION_VERDICTS = ['correct', 'ok'];

/**
 * 列の並び順。ここに無いキーは右端に追加される。
 */
var COLUMN_ORDER = [
  // 共通
  '受信日時', 'tool', 'verdict', 'category', 'page',
  'comment', 'reporter', 'email',
  // 返信・対応管理（2026-09-25 追加）
  '対応状況', '対応版', '返信文', '送信', '返信日時',
  'file', 'fileA', 'fileB',
  'ruleId', 'expected', 'actual', 'bbox',
  // ツール固有の添付
  'cond', 'configText', 'rowsText',           // ノド側の白
  'tocText', 'pageText',                      // 目次整合検版
  'aText', 'bText',                           // 下版差分チェッカー
  'detailText',                               // トンボ／ノンブル／ISBN／しおり／脚注照合
  'detectedLines', 'settings', 'unit',
  'minLen', 'maxLW', 'clTol', 'ignoreCenter', // トンボ検版
  'bookmarkCount', 'length',                  // しおり追加
  // 診断
  'diag',
  // 末尾
  'thumb', 'thumbA', 'engine', 'appVersion', 'userAgent'
];

/**
 * 画像として扱うキー名。左から順に探して最初に見つかったものを thumb に寄せる。
 * ★ thumbA はここに入れないこと。入れると thumb と取り合いになって片方が消える。
 */
var IMAGE_KEYS = ['thumb', 'imageUrl', 'image', 'screenshot', 'img', 'dataUrl'];

/** 1セルの上限（Googleスプレッドシートは5万字）。余裕をみて切る */
var CELL_MAX = 45000;

/** 送信があったら通知したい宛先。不要なら '' のまま */
var NOTIFY_TO = '';


/* ============ 返信メールの設定 ============ */

/** 返信を受け付けるドメイン。これ以外のアドレスには絶対に送らない */
var ALLOWED_DOMAIN = 'fujiwara-i.com';

/** 受け取った人が「返信」したときの宛先 */
var REPLY_TO = 'nakata@fujiwara-i.com';

/** 差出人の表示名（アドレス自体はスクリプトの持ち主のもの） */
var REPLY_FROM_NAME = 'KENPAN（中田）';

/** 返信メールの末尾に付ける署名 */
var REPLY_SIGNATURE = '中田';


/* ============ 週次レポートの設定 ============ */

/** 週次レポートの送信先。カンマ区切りで複数可 */
var REPORT_EMAIL = 'nakata@fujiwara-i.com';

/** 週次レポートの発火時刻（0〜23）。Apps Script はこの時刻〜+1時間の間に実行する */
var REPORT_HOUR = 8;

/** 集計する期間（日） */
var REPORT_DAYS = 7;

/** true … 全ツールを1通のメールにまとめる（推奨） */
var REPORT_DIGEST = true;

/** 0件のツールも本文に載せるか */
var REPORT_SHOW_ZERO = true;

/** 集計対象外のシート名。'_' で始まるシートは自動で除外される */
var REPORT_SKIP_SHEETS = [];

/** メール本文でコメント1件あたりに載せる最大文字数 */
var REPORT_COMMENT_MAX = 300;

/** verdict の表示名 */
var VLABEL = {
  correct: '正しい',
  ok: '正しい',
  false_positive: '誤検知',
  wrong: '誤り',
  missed: '見逃し',
  unsure: '判断できない'
};

/** 「要対応」として件数を強調する verdict */
var VERDICT_ALERT = ['false_positive', 'missed', 'wrong'];


/* ============ 本体 ============ */

function doPost(e) {
  // 同時に複数件届くと、見出しの読み書きや列の追加が衝突するため直列化する
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(20000);
  } catch (x) {
    logError_('ロック待ちタイムアウト', e);
    return json_({ ok: false, error: 'busy' });
  }
  try {
    var data = JSON.parse(e.postData.contents);
    var tool = String(data.tool || DEFAULT_TOOL);
    var sheet = getSheet(tool);

    normalizeKeys_(data);
    normalizeImage_(data);

    var noAction = NO_ACTION_VERDICTS.indexOf(String(data.verdict || '')) >= 0;
    var row = Object.assign({ 受信日時: new Date(), tool: tool }, data, {
      email: data.email || '',
      対応状況: noAction ? '対応不要' : '未対応',
      対応版: '', 返信文: '', 送信: false, 返信日時: ''
    });
    var r = appendRow_(sheet, row);
    返信セルの入力規則_(sheet, r.header, r.row, 1);

    if (NOTIFY_TO) notify_(tool, row);

    return json_({ ok: true });
  } catch (err) {
    logError_(err, e);
    return json_({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}

/** ブラウザで開いたときの死活確認用 */
function doGet() {
  return json_({ ok: true, service: 'KENPAN feedback', time: new Date() });
}

/**
 * ツールによって呼び名が違う項目を共通の列名に寄せる。
 */
function normalizeKeys_(data) {
  if (data.kind && !data.category) data.category = data.kind;

  if (!data.file) {
    var ab = [data.fileA, data.fileB].filter(function (x) { return x; });
    if (ab.length) data.file = ab.join(' ⇔ ');
  }

  if (data.diag && typeof data.diag === 'object') {
    data.diag = JSON.stringify(data.diag);
  }

  // アドレスは小文字・前後空白なしに揃える。形式の判定は返信時に行う
  if (data.email) data.email = String(data.email).trim().toLowerCase();

  // 返信管理の列はツールから上書きさせない
  REPLY_COLS.forEach(function (k) { delete data[k]; });
}

/**
 * 画像のキー名がツールごとに違うので thumb に寄せる。
 */
function normalizeImage_(data) {
  var tool = String(data.tool || DEFAULT_TOOL);

  var img = '';
  for (var i = 0; i < IMAGE_KEYS.length; i++) {
    var v = data[IMAGE_KEYS[i]];
    if (v && String(v).length > 0) { img = String(v); break; }
  }
  IMAGE_KEYS.forEach(function (k) { if (k !== 'thumb') delete data[k]; });

  if (!img) {
    delete data.thumb;
  } else {
    data.thumb = (img.indexOf('data:') === 0)
      ? saveImage(img, tool, data.reporter)
      : img;
  }

  if (data.thumbA && String(data.thumbA).length > 0) {
    var a = String(data.thumbA);
    data.thumbA = (a.indexOf('data:') === 0)
      ? saveImage(a, tool + '_A', data.reporter)
      : a;
  } else {
    delete data.thumbA;
  }
}


/* ============ シート ============ */

function book_() {
  return SHEET_ID ? SpreadsheetApp.openById(SHEET_ID)
                  : SpreadsheetApp.getActiveSpreadsheet();
}

function getSheet(tool) {
  return シート取得_(SHEET_NAMES[tool] || tool);
}

/** 名前でシートを取り、無ければ作る */
function シート取得_(name) {
  var ss = book_();
  var sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.setFrozenRows(1);
  }
  return sh;
}

function 見出し_(sh) {
  var lastCol = sh.getLastColumn();
  return lastCol > 0 ? sh.getRange(1, 1, 1, lastCol).getValues()[0].map(String) : [];
}

/**
 * 既存シートに email と返信管理の列が無ければ、reporter のすぐ右に差し込む。
 * 右端に足すと thumb や userAgent の先になって見づらいため。
 * 列は見出し名で引いているので、途中に差し込んでも他の処理は壊れない。
 */
function 返信列を確保_(sh) {
  var header = 見出し_(sh);
  if (header.filter(String).length === 0) return header;   // 新規シートは appendRow_ が作る

  var want = ['email'].concat(REPLY_COLS);
  var anchor = header.indexOf('reporter');
  if (anchor < 0) anchor = header.indexOf('comment');
  if (anchor < 0) anchor = header.length - 1;

  want.forEach(function (k) {
    var at = header.indexOf(k);
    if (at >= 0) { anchor = Math.max(anchor, at); return; }
    sh.insertColumnAfter(anchor + 1);                        // 1始まりの列番号
    // 差し込んだ列は左隣の書式（チェックボックス等）を引き継ぐことがあるので消す
    sh.getRange(1, anchor + 2, sh.getMaxRows(), 1).clearDataValidations();
    sh.getRange(1, anchor + 2).setValue(k).setFontWeight('bold');
    header.splice(anchor + 1, 0, k);
    anchor = anchor + 1;
  });
  return header;
}

/**
 * 見出し行を見て、足りない列を足してから1行追加する。
 * 戻り値 { header, row }（row は追加した行番号）
 */
function appendRow_(sh, row) {
  var header = 返信列を確保_(sh);

  if (header.filter(String).length === 0) {
    header = COLUMN_ORDER.filter(function (k) { return k in row; });
  }

  var known = {};
  header.forEach(function (h) { known[h] = true; });
  var add = [];
  COLUMN_ORDER.forEach(function (k) {
    if ((k in row) && !known[k]) { add.push(k); known[k] = true; }
  });
  Object.keys(row).forEach(function (k) {
    if (!known[k]) { add.push(k); known[k] = true; }
  });
  if (add.length) header = header.concat(add);

  // ★ 新規シートの既定列数は26。物理的な列数が足りなければ足す
  var need = header.length - sh.getMaxColumns();
  if (need > 0) sh.insertColumnsAfter(sh.getMaxColumns(), need);

  sh.getRange(1, 1, 1, header.length).setValues([header]);
  sh.getRange(1, 1, 1, header.length).setFontWeight('bold');

  var values = header.map(function (k) {
    var v = row[k];
    if (v === undefined || v === null) return '';
    if (v instanceof Date) return v;
    if (typeof v === 'boolean') return v;                    // チェックボックス用
    v = (typeof v === 'object') ? JSON.stringify(v) : String(v);
    return v.length > CELL_MAX ? v.slice(0, CELL_MAX) + '…(省略)' : v;
  });
  sh.appendRow(values);
  return { header: header, row: sh.getLastRow() };
}

/** 対応状況をプルダウン、送信をチェックボックスにする（startRow から n 行） */
function 返信セルの入力規則_(sh, header, startRow, n) {
  if (n < 1) return;
  var cs = header.indexOf('対応状況'), cb = header.indexOf('送信');
  if (cs >= 0) {
    sh.getRange(startRow, cs + 1, n, 1).setDataValidation(
      SpreadsheetApp.newDataValidation().requireValueInList(STATUS_LIST, true)
        .setAllowInvalid(false).build());
  }
  if (cb >= 0) {
    sh.getRange(startRow, cb + 1, n, 1).setDataValidation(
      SpreadsheetApp.newDataValidation().requireCheckbox().build());
  }
}


/* ============ 返信 ============ */

/** スプレッドシートを開いたときにメニューを出す（単純トリガー） */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('KENPAN')
    .addItem('返信文の雛形を入れる（選択中の行）', '返信雛形を入れる')
    .addSeparator()
    .addItem('返信の初期設定（最初に1回だけ）', '返信の初期設定')
    .addItem('テスト返信を自分に送る', 'テスト返信')
    .addToUi();
}

/** 対象にするシートか（_errors や _旧_… は除外） */
function 対象シートか_(sh) {
  var n = sh.getName();
  return n.charAt(0) !== '_' && REPORT_SKIP_SHEETS.indexOf(n) < 0;
}

/**
 * 最初に1回だけ実行する。
 *   - 全シートに email と返信管理の列を足す
 *   - 既存の行にもチェックボックスとプルダウンを付ける（対応状況は空欄のまま）
 *   - 「送信」チェックで動くトリガーを作る（何度実行しても1つだけ）
 */
function 返信の初期設定() {
  var ss = book_();
  var done = [];
  ss.getSheets().forEach(function (sh) {
    if (!対象シートか_(sh)) return;
    var header = 返信列を確保_(sh);
    if (header.filter(String).length === 0) return;
    var n = sh.getLastRow() - 1;
    返信セルの入力規則_(sh, header, 2, n);
    done.push(sh.getName() + '（' + Math.max(0, n) + '行）');
  });

  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === '返信トリガー') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('返信トリガー').forSpreadsheet(ss).onEdit().create();

  var msg = '返信の初期設定が終わりました。\n\n' + done.join('\n')
          + '\n\n過去の行の「対応状況」は空欄のままです。必要な行だけ選んでください。';
  Logger.log(msg);
  try { SpreadsheetApp.getUi().alert(msg); } catch (e) { /* エディタから実行したとき */ }
}

/**
 * 「送信」にチェックが入ったら返信メールを送る（インストール型トリガーから呼ばれる）。
 * ★ 関数名を変えないこと。変えたら 返信の初期設定 をもう一度実行する。
 */
function 返信トリガー(e) {
  if (!e || !e.range) return;
  var sh = e.range.getSheet();
  if (!対象シートか_(sh)) return;
  var header = 見出し_(sh);
  var cb = header.indexOf('送信');
  if (cb < 0) return;

  var c0 = e.range.getColumn(), c1 = c0 + e.range.getNumColumns() - 1;
  if (cb + 1 < c0 || cb + 1 > c1) return;                   // 送信列の編集ではない
  var r0 = Math.max(2, e.range.getRow()), r1 = e.range.getRow() + e.range.getNumRows() - 1;

  var lock = LockService.getDocumentLock();
  if (!lock.tryLock(15000)) { toast_('混み合っています。もう一度チェックしてください。'); return; }
  try {
    for (var r = r0; r <= r1; r++) {
      if (sh.getRange(r, cb + 1).getValue() !== true) continue;
      var res = 返信を送る_(sh, header, r);
      toast_(res.msg, res.ok ? '送信しました' : '送信していません');
      if (!res.ok && !res.keep) sh.getRange(r, cb + 1).setValue(false);
    }
  } finally {
    lock.releaseLock();
  }
}

/** 1行分の返信を送る。{ok, msg, keep}（keep=true のときチェックを外さない） */
function 返信を送る_(sh, header, r) {
  var v = sh.getRange(r, 1, 1, header.length).getValues()[0];
  var get = function (k) { var i = header.indexOf(k); return i >= 0 ? v[i] : ''; };
  var col = function (k) { return header.indexOf(k) + 1; };

  if (get('返信日時')) {
    return { ok: false, keep: true,
      msg: r + '行目は送信済みです（' + fmt_(get('返信日時')) + '）。もう一度送る場合は「返信日時」を消してからチェックしてください。' };
  }
  var to = String(get('email') || '').trim().toLowerCase();
  if (!to) return { ok: false, msg: r + '行目は返信先のアドレスがありません（旧版ツールからの報告）。' };
  if (!宛先OK_(to)) return { ok: false, msg: r + '行目のアドレス（' + to + '）は @' + ALLOWED_DOMAIN + ' ではないので送りません。' };
  var text = String(get('返信文') || '').trim();
  if (!text) return { ok: false, msg: r + '行目の「返信文」が空です。メニュー「KENPAN → 返信文の雛形を入れる」も使えます。' };

  var toolName = sh.getName();
  var B = [text, '', '', '――――――――――――', 'いただいたフィードバック'];
  B.push('　受信日時：' + fmt_(get('受信日時')));
  B.push('　ツール　：' + toolName);
  B.push('　判定　　：' + vlabel_(String(get('verdict') || '')));
  if (get('file')) B.push('　ファイル：' + get('file'));
  if (get('page')) B.push('　ページ　：' + plabel_(get('page')));
  B.push('　コメント：');
  B.push(String(get('comment') || '(なし)').replace(/^/gm, '　　'));
  B.push('');
  B.push('このメールに返信すると ' + REPLY_TO + ' に届きます。');
  var body = B.join('\n');

  try {
    MailApp.sendEmail({
      to: to,
      subject: '【KENPAN】' + toolName + ' へのフィードバックについて',
      body: body,
      name: REPLY_FROM_NAME,
      replyTo: REPLY_TO
    });
  } catch (err) {
    return { ok: false, msg: r + '行目の送信に失敗しました: ' + err };
  }
  sh.getRange(r, col('返信日時')).setValue(new Date());

  // 返信したら「対応済」にする（2026-09-25 追加）。
  // 「見送り」「対応不要」は、その判断を伝える返信なので書き換えない。
  var st = String(get('対応状況') || '');
  var note = '';
  if (col('対応状況') > 0 && (st === '' || st === '未対応' || st === '対応中')) {
    sh.getRange(r, col('対応状況')).setValue('対応済');
    note = '対応状況を「対応済」にしました。';
  }
  return { ok: true, msg: (get('reporter') || to) + ' さんに返信しました（' + r + '行目）。' + note };
}

function 宛先OK_(addr) {
  var re = new RegExp('^[^@\\s]+@' + ALLOWED_DOMAIN.replace(/\./g, '\\.') + '$', 'i');
  return re.test(addr);
}

/** 選択中の行の「返信文」に雛形を入れる（メニューから） */
function 返信雛形を入れる() {
  var ui = SpreadsheetApp.getUi();
  var sh = SpreadsheetApp.getActiveSheet();
  var r = sh.getActiveRange().getRow();
  if (!対象シートか_(sh) || r < 2) { ui.alert('報告の行を1つ選んでから実行してください。'); return; }

  var header = 返信列を確保_(sh);
  var v = sh.getRange(r, 1, 1, header.length).getValues()[0];
  var get = function (k) { var i = header.indexOf(k); return i >= 0 ? v[i] : ''; };
  var ci = header.indexOf('返信文') + 1;

  if (String(get('返信文') || '').trim()) {
    if (ui.alert('すでに返信文が入っています。雛形で上書きしますか？', ui.ButtonSet.YES_NO) !== ui.Button.YES) return;
  }
  var ver = String(get('対応版') || '').trim();
  var name = String(get('reporter') || '').trim();
  var text = [
    (name ? name + 'さん' : ''),
    '',
    sh.getName() + 'へのフィードバックありがとうございました。',
    ver ? ver + ' で対応しました。' : '（対応内容・対応版を書いてください）',
    '',
    '（ここに変更点を書いてください）',
    '',
    '使ってみて気になるところがあれば、またフィードバックからお知らせください。',
    '',
    REPLY_SIGNATURE
  ].join('\n').replace(/^\n+/, '');
  sh.getRange(r, ci).setValue(text);
  if (!get('email')) ui.alert('この行には返信先のアドレスがありません（旧版ツールからの報告）。雛形だけ入れました。');
}

/** 自分宛てに1通送って、メール送信の承認と見え方を確認する */
function テスト返信() {
  MailApp.sendEmail({
    to: REPLY_TO,
    subject: '【KENPAN】テスト返信',
    body: 'スプレッドシートからの返信メールはこの差出人・この形で届きます。',
    name: REPLY_FROM_NAME,
    replyTo: REPLY_TO
  });
  var msg = REPLY_TO + ' にテスト返信を送りました。';
  Logger.log(msg);
  try { SpreadsheetApp.getUi().alert(msg); } catch (e) {}
}

function toast_(msg, title) {
  try { book_().toast(msg, title || 'KENPAN', 8); } catch (e) { Logger.log(msg); }
}

function fmt_(d) {
  if (!d) return '';
  var t = (d instanceof Date) ? d : new Date(d);
  if (isNaN(t.getTime())) return String(d);
  return Utilities.formatDate(t, 'Asia/Tokyo', 'yyyy/MM/dd HH:mm');
}


/* ============ 画像 ============ */

/**
 * data URL の画像を Drive に保存してURLを返す。
 * ドメイン共有に失敗した場合は保存先フォルダ側の共有設定に任せる
 * （ANYONE_WITH_LINK へのフォールバックはしない。顧客の原稿画像のため）。
 */
function saveImage(dataUrl, tool, reporter) {
  var file = null;
  try {
    var m = String(dataUrl).match(/^data:(image\/[a-z+]+);base64,(.+)$/);
    if (!m) return '';
    var ext = m[1] === 'image/png' ? 'png' : 'jpg';
    var name = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMdd-HHmmss')
             + '_' + tool + (reporter ? '_' + String(reporter).replace(/[\/\\\s]/g, '') : '')
             + '.' + ext;
    var blob = Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], name);
    file = folder_().createFile(blob);
  } catch (err) {
    return '(画像の保存に失敗: ' + err + ')';
  }

  try {
    file.setSharing(DriveApp.Access.DOMAIN_WITH_LINK, DriveApp.Permission.VIEW);
  } catch (e1) {
    Logger.log('共有設定はスキップしました（フォルダ側の設定が引き継がれます）: ' + e1);
  }

  return file.getUrl();
}

function folder_() {
  var it = DriveApp.getFoldersByName(IMAGE_FOLDER);
  return it.hasNext() ? it.next() : DriveApp.createFolder(IMAGE_FOLDER);
}


/* ============ 補助 ============ */

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o))
    .setMimeType(ContentService.MimeType.JSON);
}

function notify_(tool, row) {
  try {
    MailApp.sendEmail({
      to: NOTIFY_TO,
      subject: '[KENPAN] ' + (SHEET_NAMES[tool] || tool) + ' フィードバック（' + (row.verdict || '') + '）',
      body: [
        'ツール: ' + (SHEET_NAMES[tool] || tool),
        '判定: ' + (row.verdict || ''),
        '種別: ' + (row.category || ''),
        '報告者: ' + (row.reporter || '(未記入)') + (row.email ? ' <' + row.email + '>' : ''),
        '条件: ' + (row.cond || ''),
        '',
        row.comment || '(コメントなし)',
        '',
        book_().getUrl()
      ].join('\n')
    });
  } catch (err) { /* 通知の失敗で本体を止めない */ }
}

function logError_(err, e) {
  try {
    var ss = book_();
    var sh = ss.getSheetByName('_errors') || ss.insertSheet('_errors');
    sh.appendRow([new Date(), String(err),
      (e && e.postData ? String(e.postData.contents).slice(0, 3000) : '')]);
  } catch (x) { /* ここで失敗したら諦める */ }
}


/* ============================================================
 * 週次レポート
 * ============================================================ */

/** 週次トリガーが呼ぶ入口。名前を変えないこと。 */
function weeklyReport() {
  var stats = collectAll_();

  if (REPORT_DIGEST) {
    sendDigest_(stats);
  } else {
    stats.forEach(function (s) {
      try {
        MailApp.sendEmail(REPORT_EMAIL, subjectFor_(s.label, s), bodyFor_(s) + footer_());
      } catch (err) {
        Logger.log('送信失敗: ' + s.label + ' / ' + err);
      }
    });
  }
}

function collectAll_() {
  var ss = book_();
  var since = new Date().getTime() - REPORT_DAYS * 24 * 60 * 60 * 1000;
  var out = [];

  ss.getSheets().forEach(function (sh) {
    if (!対象シートか_(sh)) return;
    var name = sh.getName();
    try {
      out.push(collectSheet_(sh, since));
    } catch (err) {
      Logger.log('集計失敗: ' + name + ' / ' + err);
      out.push({ label: name, error: String(err), rows: [], count: 0,
                 byVerdict: {}, byCategory: {}, alert: 0, notRun: 0, pending: [] });
    }
  });

  return out;
}

function diagRan_(s) {
  if (!s) return null;
  try {
    var d = JSON.parse(s);
    return (typeof d.ran === 'boolean') ? d.ran : null;
  } catch (e) { return null; }
}

function collectSheet_(sh, since) {
  var res = { label: sh.getName(), error: '', rows: [], count: 0,
              byVerdict: {}, byCategory: {}, alert: 0, notRun: 0, pending: [] };

  var lastRow = sh.getLastRow();
  var lastCol = sh.getLastColumn();
  if (lastRow < 2 || lastCol < 1) return res;

  var values = sh.getRange(1, 1, lastRow, lastCol).getValues();
  var header = values.shift().map(String);
  var idx = {};
  header.forEach(function (h, i) { idx[h] = i; });

  var tsKey = ('受信日時' in idx) ? '受信日時'
            : ('timestamp' in idx) ? 'timestamp'
            : null;

  var get = function (r, key) {
    return (key in idx) ? r[idx[key]] : '';
  };

  values.forEach(function (r, i) {
    // 未対応は期間に関係なく拾う（放置に気付くため）
    if (String(get(r, '対応状況')) === '未対応') {
      res.pending.push({
        row: i + 2,
        when: fmt_(tsKey !== null ? r[idx[tsKey]] : ''),
        verdict: String(get(r, 'verdict') || ''),
        reporter: String(get(r, 'reporter') || ''),
        comment: String(get(r, 'comment') || '')
      });
    }

    if (tsKey !== null) {
      var raw = r[idx[tsKey]];
      var t = (raw instanceof Date) ? raw.getTime() : new Date(raw).getTime();
      if (isNaN(t) || t < since) return;
    }

    var verdict = String(get(r, 'verdict') || '');
    var category = String(get(r, 'category') || get(r, 'kind') || '');
    var ran = diagRan_(String(get(r, 'diag') || ''));

    res.count++;
    if (verdict) res.byVerdict[verdict] = (res.byVerdict[verdict] || 0) + 1;
    if (category) res.byCategory[category] = (res.byCategory[category] || 0) + 1;
    if (VERDICT_ALERT.indexOf(verdict) >= 0) res.alert++;
    if (ran === false) res.notRun++;

    res.rows.push({
      verdict: verdict,
      category: category,
      file: String(get(r, 'file') || get(r, 'fileA') || ''),
      fileB: String(get(r, 'fileB') || ''),
      page: String(get(r, 'page') || ''),
      comment: String(get(r, 'comment') || ''),
      reporter: String(get(r, 'reporter') || ''),
      ruleId: String(get(r, 'ruleId') || ''),
      expected: String(get(r, 'expected') || ''),
      actual: String(get(r, 'actual') || ''),
      thumb: String(get(r, 'thumb') || get(r, 'imageUrl') || ''),
      thumbA: String(get(r, 'thumbA') || ''),
      ran: ran
    });
  });

  return res;
}


/* ---- メール組み立て ---- */

function vlabel_(v) {
  if (!v) return '(未記入)';
  return VLABEL[v] || v;
}

function plabel_(p) {
  if (!p) return '';
  return /^[0-9]+$/.test(String(p).trim()) ? 'p' + p : String(p);
}

function joinParts_(parts, sep) {
  return parts.filter(function (x) { return x; }).join(sep);
}

function subjectFor_(label, s) {
  if (s.error) return '【' + label + '】週次レポート: 集計エラー';
  if (s.count === 0) return '【' + label + '】今週のフィードバック: 0件';
  return '【' + label + '】今週のフィードバック: ' + s.count + '件'
       + (s.alert ? '（要確認 ' + s.alert + '件）' : '');
}

function bodyFor_(s) {
  var L = [];

  if (s.error) {
    L.push('■ ' + s.label);
    L.push('　集計中にエラーが発生しました: ' + s.error);
    L.push('　※ 他のツールの集計は正常に完了しています。');
    return L.join('\n');
  }

  var pend = s.pending || [];
  var pendLine = pend.length ? '　［未対応］' + pend.length + '件（累計）' : '';

  if (s.count === 0) {
    L.push('■ ' + s.label + ': 0件');
    if (pendLine) L.push(pendLine);
    pushPending_(L, pend);
    return L.join('\n');
  }

  L.push('■ ' + s.label + ': ' + s.count + '件');
  if (pendLine) L.push(pendLine);

  var vs = Object.keys(s.byVerdict);
  if (vs.length) {
    vs.sort(function (a, b) { return s.byVerdict[b] - s.byVerdict[a]; });
    L.push('　［判定］' + vs.map(function (v) {
      return vlabel_(v) + ' ' + s.byVerdict[v] + '件';
    }).join(' ／ '));
  }

  var cs = Object.keys(s.byCategory);
  if (cs.length) {
    cs.sort(function (a, b) { return s.byCategory[b] - s.byCategory[a]; });
    L.push('　［種別］' + cs.map(function (c) {
      return c + ' ' + s.byCategory[c] + '件';
    }).join(' ／ '));
  }

  if (s.notRun) {
    L.push('　［要注意］' + s.notRun + '件は検査ロジックが実行されていません'
         + '（テキストレイヤー無し等。diag列を確認してください）');
  }

  var withComment = s.rows.filter(function (r) { return r.comment; });
  if (withComment.length) {
    L.push('');
    L.push('　【コメント】');
    withComment.forEach(function (r) {
      var c = r.comment.length > REPORT_COMMENT_MAX
        ? r.comment.slice(0, REPORT_COMMENT_MAX) + '…（続きはシートで）'
        : r.comment;
      var head = joinParts_([
        joinParts_([r.file, r.fileB], ' / '),
        plabel_(r.page)
      ], ' ');
      L.push('　・[' + vlabel_(r.verdict) + (r.category ? '／' + r.category : '') + ']'
        + (head ? ' ' + head : '')
        + '（' + (r.reporter || '匿名') + '）'
        + (r.ran === false ? '　※検査未実行' : ''));
      L.push('　　' + c.replace(/\n/g, '\n　　'));
    });
  }

  var withDetail = s.rows.filter(function (r) { return r.ruleId; });
  if (withDetail.length) {
    L.push('');
    L.push('　【修正用の詳細】');
    withDetail.forEach(function (r) {
      var d = joinParts_([r.file, plabel_(r.page)], ' ');
      L.push('　・[' + r.ruleId + '／' + vlabel_(r.verdict) + ']' + (d ? ' ' + d : ''));
      if (r.expected || r.actual) {
        L.push('　　期待値:「' + (r.expected || '-') + '」／実際:「' + (r.actual || '-') + '」');
      }
      if (r.thumb)  L.push('　　画像B: ' + r.thumb);
      if (r.thumbA) L.push('　　画像A: ' + r.thumbA);
    });
  }

  pushPending_(L, pend);
  return L.join('\n');
}

/** 未対応の一覧（古い順に最大10件） */
function pushPending_(L, pend) {
  if (!pend.length) return;
  L.push('');
  L.push('　【未対応】');
  pend.slice(0, 10).forEach(function (p) {
    var c = p.comment.length > 60 ? p.comment.slice(0, 60) + '…' : p.comment;
    L.push('　・' + p.row + '行目 ' + p.when + ' [' + vlabel_(p.verdict) + ']（' + (p.reporter || '匿名') + '）'
         + (c ? ' ' + c.replace(/\n/g, ' ') : ''));
  });
  if (pend.length > 10) L.push('　　ほか ' + (pend.length - 10) + '件');
}

function sendDigest_(stats) {
  var total = 0, alert = 0, errs = 0, notRun = 0, pending = 0;
  stats.forEach(function (s) {
    total += s.count;
    alert += s.alert;
    notRun += s.notRun;
    pending += (s.pending || []).length;
    if (s.error) errs++;
  });

  var L = [];
  L.push('直近' + REPORT_DAYS + '日間のフィードバック集計です。');
  L.push('');
  L.push('合計 ' + total + '件' + (alert ? '（うち要確認 ' + alert + '件）' : ''));
  if (pending) L.push('未対応 ' + pending + '件（累計。対応状況が「未対応」の行）');
  if (notRun) L.push('※ ' + notRun + '件は検査ロジックが実行されていません（下記参照）');
  if (errs)   L.push('※ ' + errs + '件のシートで集計エラーが発生しています（下記参照）');
  L.push('');
  L.push('────────────');

  var shown = 0;
  stats.forEach(function (s) {
    if (!REPORT_SHOW_ZERO && s.count === 0 && !s.error && !(s.pending || []).length) return;
    L.push('');
    L.push(bodyFor_(s));
    shown++;
  });

  if (!shown) {
    L.push('');
    L.push('（対象データがありませんでした）');
  }

  var subject = '【KENPAN】今週のフィードバック: ' + total + '件'
    + (alert ? '（要確認 ' + alert + '件）' : '')
    + (pending ? ' 未対応' + pending + '件' : '')
    + (errs ? ' ※集計エラーあり' : '');

  try {
    MailApp.sendEmail(REPORT_EMAIL, subject, L.join('\n') + footer_());
  } catch (err) {
    Logger.log('週次レポートの送信に失敗: ' + err);
    throw err;
  }
}

function footer_() {
  var url = '';
  try { url = book_().getUrl(); } catch (e) { url = '(URL取得不可)'; }
  return [
    '',
    '',
    '────────────',
    '▼ スプレッドシートを開く',
    url,
    '',
    '※ 詳しい改善提案がほしい週は、スプレッドシートを開いて中身をコピーし、Coworkに貼ってください。'
  ].join('\n');
}


/* ============ トリガー設定 ============ */

/**
 * 週次トリガー（毎週月曜 REPORT_HOUR 時）を設定する。
 * 既存の weeklyReport トリガーは全部消してから作り直す。返信トリガーには触らない。
 */
function setupWeeklyTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'weeklyReport') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('weeklyReport')
    .timeBased()
    .onWeekDay(ScriptApp.WeekDay.MONDAY)
    .atHour(REPORT_HOUR)
    .create();
  Logger.log('週次トリガーを設定しました: 毎週月曜 ' + REPORT_HOUR + '時台');
}

/** 今あるトリガーの一覧を実行ログに出す（確認用） */
function checkTriggers() {
  var ts = ScriptApp.getProjectTriggers();
  if (!ts.length) {
    Logger.log('トリガーは1つも設定されていません。setupWeeklyTrigger と 返信の初期設定 を実行してください。');
    return;
  }
  ts.forEach(function (t) {
    Logger.log('関数: ' + t.getHandlerFunction() + ' / 種別: ' + t.getEventType());
  });
  Logger.log('スクリプトのタイムゾーン: ' + Session.getScriptTimeZone());
}

/** 週次レポートを今すぐ手動で送る（動作確認用） */
function テストレポート送信() {
  weeklyReport();
  Logger.log('週次レポートを送信しました。' + REPORT_EMAIL + ' を確認してください。');
}


/* ============================================================
 * タブの統合（1回だけ実行する）― 2026-09-14 版から変更なし
 * ============================================================ */
function 一度だけ統合() {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('統合済み')) {
    Logger.log('この統合はすでに実行済みです（' + props.getProperty('統合済み') + '）。'
             + '二重コピーを防ぐため何もしませんでした。'
             + 'どうしてもやり直す場合は 統合済みフラグを消す() を実行してください。');
    return;
  }

  統合_('feedback',          '下版差分チェッカー');
  統合_('feedback_tombo',    'トンボ検版');
  統合_('tombo_kenpan',      'トンボ検版');
  統合_('feedback_toc',      '目次整合検版');
  統合_('feedback_nombre',   'ノンブル検版');
  統合_('feedback_isbn',     'ISBN検版');
  統合_('feedback_bookmark', 'しおり追加');
  未使用シートを退避_();

  props.setProperty('統合済み',
    Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd HH:mm'));
  Logger.log('統合が終わりました。');
}

function 統合済みフラグを消す() {
  PropertiesService.getScriptProperties().deleteProperty('統合済み');
  Logger.log('フラグを消しました。次回 一度だけ統合 が実行できます。');
}

function 統合_(from, to) {
  var ss = book_();
  var src = ss.getSheetByName(from);
  if (!src) { Logger.log('タブが無い（そのまま進みます）: ' + from); return; }
  if (from === to) return;

  var lastRow = src.getLastRow(), lastCol = src.getLastColumn();
  if (lastRow >= 2 && lastCol >= 1) {
    var v = src.getRange(1, 1, lastRow, lastCol).getValues();
    var header = v.shift().map(String);
    var dst = シート取得_(to);
    v.forEach(function (r) {
      var row = {};
      header.forEach(function (h, i) { if (h) row[h] = r[i]; });
      if (row['timestamp'] && !row['受信日時']) row['受信日時'] = row['timestamp'];
      if (row['imageUrl']  && !row['thumb'])    row['thumb']    = row['imageUrl'];
      if (row['kind']      && !row['category']) row['category'] = row['kind'];
      delete row['timestamp']; delete row['imageUrl']; delete row['kind'];
      if (!row['tool']) row['tool'] = from;
      appendRow_(dst, row);
    });
    Logger.log(from + ' → ' + to + ' : ' + v.length + '行を移しました');
  } else {
    Logger.log('中身が空でした: ' + from);
  }
  src.setName('_旧_' + from);
}

function 未使用シートを退避_() {
  ['シート1', 'Sheet1', 'シート 1'].forEach(function (n) {
    var sh = book_().getSheetByName(n);
    if (sh && sh.getLastRow() < 2) {
      sh.setName('_未使用');
      Logger.log(n + ' を _未使用 に変更しました');
    }
  });
}


/* ============ 動作確認 ============ */

/** 脚注照合の送信テスト。「脚注照合」シートに1行入れば成功 */
function テスト送信_脚注照合() {
  doPost({ postData: { contents: JSON.stringify({
    tool: 'footnote_kenpan',
    verdict: 'false_positive',
    category: '注の位置（同ページ・次ページ）',
    page: 'p.16',
    comment: 'テスト送信です',
    reporter: 'テスト',
    email: REPLY_TO,
    ruleId: 'FN-REF-none',
    expected: '注42の脚注が同ページか次ページにある',
    actual: 'テスト',
    detailText: 'テスト',
    diag: { ran: true, note: 'テスト' },
    engine: 'pdfjs-text',
    appVersion: 'v1.0',
    userAgent: 'test'
  }) } });
  Logger.log('「脚注照合」シートの最終行を確認してください。確認したらその行は消してかまいません。');
}

/** 基本の送信テスト（email 付き）。「ノド側の白」に1行入り、対応状況が「未対応」になれば成功 */
function テスト送信() {
  doPost({ postData: { contents: JSON.stringify({
    tool: 'nodo_shiro',
    verdict: 'wrong',
    category: '継ぎ目・貼る面',
    page: '巻末4p',
    comment: 'テスト送信です',
    reporter: 'テスト',
    email: REPLY_TO,
    cond: '製本:無線・無線PUR / 綴じ:右 / 16p掛け / 総頁:204 / 既定:前で貼る',
    appVersion: 'v6',
    userAgent: 'test'
  }) } });
  Logger.log('「ノド側の白」シートの最終行で、email・対応状況（未対応）・送信（チェックボックス）を確認してください。'
           + 'その行で雛形を入れて送信にチェックすると、' + REPLY_TO + ' に返信が届きます。');
}

function テスト送信_AB画像と診断() {
  var px = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
  doPost({ postData: { contents: JSON.stringify({
    tool: 'pdf_diff',
    verdict: 'missed',
    kind: '文字／内容変更',
    page: 1,
    fileA: 'テストA.pdf',
    fileB: 'テストB.pdf',
    comment: 'thumbA と diag の受け取り確認',
    reporter: 'テスト',
    email: REPLY_TO,
    thumb: px,
    thumbA: px,
    diag: { ran: false, inputs: { aItems: 0, bItems: 0 }, note: 'テスト' },
    engine: 'pdfjs',
    appVersion: 'v1.13',
    userAgent: 'test'
  }) } });
  Logger.log('「下版差分チェッカー」シートで thumb / thumbA / diag / email を確認してください。');
}
