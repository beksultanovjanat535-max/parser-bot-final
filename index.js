const TelegramBot = require('node-telegram-bot-api');
const puppeteer = require('puppeteer-extra');
const StealthPlugin = require('puppeteer-extra-plugin-stealth');
const fs = require('fs');
puppeteer.use(StealthPlugin());

// Токен берется из переменных окружения (Railway)
const TOKEN = process.env.TOKEN; 

const bot = new TelegramBot(TOKEN, {
    polling: true,
    request: { agentOptions: { keepAlive: true, family: 4 } }
});

console.log("Бот с кнопками запущен и ждет сообщений...");

// Функция для парсинга (осталась без изменений)
async function parseWebsite(chatId, url) {
    bot.sendMessage(chatId, `Начинаю парсинг:\n${url}\nПодожди 15-20 секунд...`);
    
    try {
        const browser = await puppeteer.launch({ headless: true }); 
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
        console.error("Ошибка:", error.message);
        bot.sendMessage(chatId, `Ошибка: ${error.message}`);
    }
}

// --- НОВЫЙ БЛОК С КНОПКАМИ ---

// Команда /start
bot.onText(/\/start/, (msg) => {
    const chatId = msg.chat.id;
    const options = {
        reply_markup: {
            keyboard: [
                [{ text: "🚌 Транспорт (Бишкек-Каракол)" }, { text: "💵 Курсы валют (ЦБ РФ)" }],
                [{ text: "❓ Помощь" }]
            ],
            resize_keyboard: true // Делает кнопки аккуратными
        }
    };
    bot.sendMessage(chatId, "Привет! Я бот-парсер. Выбери, какие данные ты хочешь собрать:", options);
});

// Обработка нажатий на кнопки
bot.on('message', (msg) => {
    const chatId = msg.chat.id;
    const text = msg.text;

    if (text === "🚌 Транспорт (Бишкек-Каракол)") {
        parseWebsite(chatId, 'https://arashantransfer.com/ru/guide/bishkek-karakol-marshrutka/');
    } else if (text === "💵 Курсы валют (ЦБ РФ)") {
        parseWebsite(chatId, 'https://www.cbr.ru/currency_base/daily/');
    } else if (text === "❓ Помощь") {
        bot.sendMessage(chatId, "Этот бот создан для сбора данных с сайтов.\n\nНажми на кнопку, чтобы получить готовый Excel-файл.\n\nЕсли нужен парсинг другого сайта — напиши мне!");
    } else if (text && text.startsWith('http')) {
        // Если клиент просто прислал ссылку
        parseWebsite(chatId, text);
    }
});
