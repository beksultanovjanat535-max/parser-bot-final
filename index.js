const TelegramBot = require('node-telegram-bot-api');
const puppeteer = require('puppeteer-extra');
const StealthPlugin = require('puppeteer-extra-plugin-stealth');
const fs = require('fs');
const express = require('express');
puppeteer.use(StealthPlugin());

const TOKEN = process.env.TOKEN; 
const WEBAPP_URL = process.env.WEBAPP_URL; 

// --- 1. ВЕБ-СЕРВЕР ---
const app = express();
app.use(express.json()); // Важно для Webhook
app.use(express.static(__dirname)); 

const port = process.env.PORT || 3000;

// --- 2. БОТ (БЕЗ POLLING, С WEBHOOK) ---
const bot = new TelegramBot(TOKEN, { 
    // polling: true, // МЫ УБРАЛИ ЭТО, ЧТОБЫ НЕ БЫЛО КОНФЛИКТА 409
    request: { agentOptions: { keepAlive: true, family: 4 } }
});

// Подключаем Webhook к нашему express-серверу
app.post(`/bot${TOKEN}`, (req, res) => {
    bot.processUpdate(req.body);
    res.sendStatus(200);
});

// Запускаем сервер
app.listen(port, '0.0.0.0', () => {
    console.log(`Веб-сервер запущен на порту ${port}`);
    
    // Регистрируем Webhook в Telegram (используем URL, который дает Render)
    const webhookUrl = process.env.RENDER_EXTERNAL_URL 
        ? `${process.env.RENDER_EXTERNAL_URL}/bot${TOKEN}` 
        : null;

    if (webhookUrl) {
        bot.setWebHook(webhookUrl).then(() => {
            console.log(`✅ Вебхук успешно установлен на ${webhookUrl}`);
        }).catch(err => {
            console.error("❌ Ошибка установки вебхука:", err.message);
        });
    } else {
        console.log("⚠️ RENDER_EXTERNAL_URL не найден. Вебхук не установлен.");
    }
});

console.log("Бот с Mini App запущен в режиме Webhook...");

// --- 3. ЛОГИКА ПАРСИНГА ---
async function parseWebsite(chatId, url) {
    bot.sendMessage(chatId, `Начинаю парсинг:\n${url}\nПодожди 15-20 секунд...`);
    
    try {
        const browser = await puppeteer.launch({ 
            headless: "new",
            args: [
                '--no-sandbox', 
                '--disable-setuid-sandbox',
                '--disable-dev-shm-usage',
                '--single-process',
                '--no-zygote',
                '--disable-gpu'
            ] 
        }); 
        const page = await browser.newPage();
        await page.goto(url, { waitUntil: 'networkidle2', timeout: 60000 });
        await new Promise(r => setTimeout(r, 3000));

        let results = [];
        let csvHeader = "";

        if (url.includes('arashantransfer.com')) {
            results = await page.evaluate(() => {
                const rows = document.querySelectorAll('table tr');
                const data = [];
                for (let i = 1; i < rows.length; i++) {
                    const cells = rows[i].querySelectorAll('td');
                    if (cells.length >= 4) {
                        data.push({ type: cells[0].innerText.trim(), price: cells[1].innerText.trim(), time: cells[2].innerText.trim(), from: cells[3].innerText.trim() });
                    }
                }
                return data;
            });
            csvHeader = "Тип;Цена;Время;Откуда\n";
        } else if (url.includes('cbr.ru')) {
            results = await page.evaluate(() => {
                const rows = document.querySelectorAll('table tr');
                const data = [];
                for (let i = 1; i < rows.length; i++) {
                    const cells = rows[i].querySelectorAll('td');
                    if (cells.length >= 5) {
                        data.push({ code: cells[1].innerText.trim(), name: cells[3].innerText.trim(), rate: cells[4].innerText.trim() });
                    }
                }
                return data;
            });
            csvHeader = "Код;Валюта;Курс\n";
        } else {
            results = await page.evaluate(() => {
                const text = document.body.innerText;
                const lines = text.split('\n').filter(l => l.trim().length > 5);
                return lines.map(line => ({ text: line }));
            });
            csvHeader = "Текст\n";
        }

        await browser.close();

        if (results.length === 0) {
            bot.sendMessage(chatId, "Не удалось найти данные на этом сайте.");
            return;
        }

        let csvContent = "";
        if (url.includes('arashantransfer.com')) {
            csvContent = results.map(r => `${r.type};${r.price};${r.time};${r.from}`).join('\n');
        } else if (url.includes('cbr.ru')) {
            csvContent = results.map(r => `${r.code};${r.name};${r.rate}`).join('\n');
        } else {
            csvContent = results.map(r => `${r.text}`).join('\n');
        }

        const fileName = `data_${Date.now()}.csv`;
        fs.writeFileSync(fileName, "\uFEFF" + csvHeader + csvContent);
        await bot.sendDocument(chatId, fileName, { caption: "Готово! Вот данные с сайта." });
        fs.unlinkSync(fileName);

    } catch (error) {
        console.error("Ошибка парсинга:", error.message);
        bot.sendMessage(chatId, `Ошибка: ${error.message}`);
    }
}

// --- 4. ОБРАБОТКА КОМАНД ---
bot.onText(/\/start/, (msg) => {
    const chatId = msg.chat.id;
    const options = {
        reply_markup: {
            inline_keyboard: [
                [{ text: "🚀 Открыть Mini App", web_app: { url: WEBAPP_URL } }]
            ]
        }
    };
    bot.sendMessage(chatId, "Привет! Нажми на кнопку ниже, чтобы открыть мое приложение:", options);
});

// Обработка данных из Mini App
bot.on('web_app_data', async (msg) => {
    console.log("ПОЛУЧЕНЫ ДАННЫЕ ИЗ MINI APP:", msg.web_app_data.data); 
    
    const chatId = msg.chat.id;
    const data = msg.web_app_data.data;

    if (data === 'transport') {
        parseWebsite(chatId, 'https://arashantransfer.com/ru/guide/bishkek-karakol-marshrutka/');
    } else if (data === 'currency') {
        parseWebsite(chatId, 'https://www.cbr.ru/currency_base/daily/');
    } else {
        bot.sendMessage(chatId, "Неизвестная команда.");
    }
});

// Обработка текстовых ссылок
bot.on('message', (msg) => {
    const text = msg.text;
    if (text && text.startsWith('http')) {
        parseWebsite(msg.chat.id, text);
    }
});
