const TelegramBot = require('node-telegram-bot-api');
const fs = require('fs');
const path = require('path');
const os = require('os');

const TOKEN = '8676568599:AAEC9WRtjzRxs8OG5FDQiGuWFTYHOZEF04c';
const bot = new TelegramBot(TOKEN, { polling: true });

const MAX_NUMBERS = 100_000;
const CHUNK_SIZES = [1000, 3000, 5000, 10000, 20000];

// Stockage temporaire par utilisateur
const sessions = {};

console.log('✅ Bot démarré !');

// ─── /start ───────────────────────────────────────────────────────────────────
bot.onText(/\/start/, (msg) => {
  const chatId = msg.chat.id;
  sessions[chatId] = null;

  bot.sendMessage(chatId,
    `👋 *Bienvenue sur le Bot Diviseur de Numéros !*\n\n` +
    `📋 *Comment ça marche :*\n` +
    `1️⃣ Envoie-moi un fichier *.txt* (1 numéro par ligne)\n` +
    `2️⃣ Je te montre le total de numéros détectés\n` +
    `3️⃣ Choisis la taille des lots avec les boutons\n` +
    `4️⃣ Je te renvoie les fichiers découpés ✅\n\n` +
    `📁 *Limite :* 100 000 numéros maximum\n\n` +
    `➡️ Envoie ton fichier .txt pour commencer !`,
    { parse_mode: 'Markdown' }
  );
});

// ─── /help ────────────────────────────────────────────────────────────────────
bot.onText(/\/help/, (msg) => {
  bot.sendMessage(msg.chat.id,
    `📖 *Aide*\n\n` +
    `• Envoie un fichier *.txt* avec 1 numéro par ligne\n` +
    `• Choisis ensuite la taille des lots :\n` +
    `  ▸ *1k* → fichiers de 1 000 numéros\n` +
    `  ▸ *3k* → fichiers de 3 000 numéros\n` +
    `  ▸ *5k* → fichiers de 5 000 numéros\n` +
    `  ▸ *10k* → fichiers de 10 000 numéros\n` +
    `  ▸ *20k* → fichiers de 20 000 numéros\n\n` +
    `💡 *Exemple :* 100k numéros ÷ 5k = 20 fichiers de 5k`,
    { parse_mode: 'Markdown' }
  );
});

// ─── Réception du fichier .txt ────────────────────────────────────────────────
bot.on('document', async (msg) => {
  const chatId = msg.chat.id;
  const doc = msg.document;

  if (!doc.file_name.endsWith('.txt')) {
    return bot.sendMessage(chatId,
      `❌ Fichier invalide. Envoie un fichier *.txt* s'il te plaît.`,
      { parse_mode: 'Markdown' }
    );
  }

  const waitMsg = await bot.sendMessage(chatId, `⏳ Lecture du fichier en cours...`);

  try {
    // Téléchargement
    const fileInfo = await bot.getFile(doc.file_id);
    const fileUrl = `https://api.telegram.org/file/bot${TOKEN}/${fileInfo.file_path}`;

    const https = require('https');
    const fileContent = await new Promise((resolve, reject) => {
      let data = '';
      https.get(fileUrl, (res) => {
        res.on('data', chunk => data += chunk);
        res.on('end', () => resolve(data));
        res.on('error', reject);
      });
    });

    // Nettoyage et comptage
    const numbers = fileContent
      .split('\n')
      .map(l => l.trim())
      .filter(l => l.length > 0);

    const total = numbers.length;

    if (total === 0) {
      await bot.editMessageText(`⚠️ Le fichier est vide !`, {
        chat_id: chatId, message_id: waitMsg.message_id
      });
      return;
    }

    if (total > MAX_NUMBERS) {
      await bot.editMessageText(
        `❌ Trop de numéros ! Maximum *${MAX_NUMBERS.toLocaleString()}*, ton fichier en contient *${total.toLocaleString()}*.`,
        { chat_id: chatId, message_id: waitMsg.message_id, parse_mode: 'Markdown' }
      );
      return;
    }

    // Sauvegarde en session
    sessions[chatId] = { numbers, total, fileName: doc.file_name };

    // Boutons inline
    const buttons = CHUNK_SIZES
      .filter(size => size < total) // Affiche seulement les tailles pertinentes
      .map(size => ({
        text: `📦 ${size >= 1000 ? (size / 1000) + 'k' : size} numéros/fichier → ${Math.ceil(total / size)} fichiers`,
        callback_data: `split_${size}`
      }));

    // Ajouter option "1 seul fichier" si aucun bouton
    if (buttons.length === 0) {
      buttons.push({
        text: `📄 1 seul fichier (${total} numéros)`,
        callback_data: `split_${total}`
      });
    }

    // Toujours proposer un fichier complet en dernier
    buttons.push({
      text: `📄 Garder en 1 fichier (${total.toLocaleString()} numéros)`,
      callback_data: `split_${total}`
    });

    await bot.editMessageText(
      `✅ Fichier reçu : *${total.toLocaleString()} numéros* détectés.\n\n` +
      `📦 *Choisis la taille de chaque lot :*`,
      {
        chat_id: chatId,
        message_id: waitMsg.message_id,
        parse_mode: 'Markdown',
        reply_markup: {
          inline_keyboard: buttons.map(b => [b])
        }
      }
    );

  } catch (err) {
    console.error(err);
    await bot.editMessageText(`❌ Erreur lors de la lecture du fichier.`, {
      chat_id: chatId, message_id: waitMsg.message_id
    });
  }
});

// ─── Clic sur un bouton ───────────────────────────────────────────────────────
bot.on('callback_query', async (query) => {
  const chatId = query.message.chat.id;
  const data = query.data;

  await bot.answerCallbackQuery(query.id);

  if (!data.startsWith('split_')) return;

  const chunkSize = parseInt(data.replace('split_', ''));
  const session = sessions[chatId];

  if (!session) {
    return bot.sendMessage(chatId,
      `❌ Session expirée. Renvoie ton fichier .txt pour recommencer.`
    );
  }

  const { numbers, total, fileName } = session;
  const nbFichiers = Math.ceil(total / chunkSize);

  // Confirmation
  await bot.editMessageText(
    `⏳ Découpage en cours...\n` +
    `📊 *${total.toLocaleString()} numéros* → *${nbFichiers} fichier(s)* de *${chunkSize.toLocaleString()}*`,
    {
      chat_id: chatId,
      message_id: query.message.message_id,
      parse_mode: 'Markdown'
    }
  );

  // Découpage et envoi
  const baseName = fileName.replace('.txt', '');
  const tmpDir = os.tmpdir();

  let success = 0;
  for (let i = 0; i < numbers.length; i += chunkSize) {
    const chunk = numbers.slice(i, i + chunkSize);
    const partNum = Math.floor(i / chunkSize) + 1;
    const outName = `${baseName}_partie_${partNum}_sur_${nbFichiers}.txt`;
    const outPath = path.join(tmpDir, outName);

    fs.writeFileSync(outPath, chunk.join('\n'), 'utf8');

    await bot.sendDocument(chatId, outPath, {
      caption: `📄 Partie *${partNum}/${nbFichiers}* — ${chunk.length.toLocaleString()} numéros`,
      parse_mode: 'Markdown'
    });

    fs.unlinkSync(outPath);
    success++;
  }

  await bot.sendMessage(chatId,
    `✅ *Terminé !* ${success} fichier(s) envoyé(s) avec succès.\n\n` +
    `➡️ Envoie un nouveau fichier .txt pour recommencer !`,
    { parse_mode: 'Markdown' }
  );

  sessions[chatId] = null;
});

// ─── Messages texte sans contexte ────────────────────────────────────────────
bot.on('message', (msg) => {
  if (msg.document || msg.text?.startsWith('/')) return;
  bot.sendMessage(msg.chat.id,
    `ℹ️ Envoie un fichier *.txt* pour commencer, ou tape /start pour l'aide.`,
    { parse_mode: 'Markdown' }
  );
});
