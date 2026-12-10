const TelegramBot = require('node-telegram-bot-api');
const puppeteer = require('puppeteer-extra');
const StealthPlugin = require('puppeteer-extra-plugin-stealth');
const fs = require('fs');
puppeteer.use(StealthPlugin());

// ТВОЙ НОВЫЙ ТОКЕН
const TOKEN = '9059031278:AAE9nYeBAVoyj7KnOQlBEfVHAr0G1hEfTRc';

const bot = new TelegramBot(TOKEN, {
    polling: true,
    request: { agentOptions: { keepAlive: true, family: 4 } }
});

console.log("Бот запущен и ждет сообщений...");

async function parseWebsite(chatId, url) {
    bot.sendMessage(chatId, `Начинаю парсинг:\n${url}\nПодожди 15-20 секунд...`);
    
    try {
        const browser = await puppeteer.launch({ headless: true }); 
        const page = await browser.newPage();
        await page.goto(url, { waitUntil: 'networkidle2', timeout: 60000 });
        await new Promise(r => setTimeout(r, 3000));

        let results = [];
        let csvHeader = "";

        // --- ЛОГИКА ВЫБОРА САЙТА ---

        if (url.includes('arashantransfer.com')) {
            console.log("Распознан сайт транспорта. Собираю таблицу...");
            results = await page.evaluate(() => {
                const rows = document.querySelectorAll('table tr');
                const data = [];
                for (let i = 1; i < rows.length; i++) {
                    const cells = rows[i].querySelectorAll('td');
                    if (cells.length >= 4) {
                        data.push({
                            type: cells[0].innerText.trim(),
                            price: cells[1].innerText.trim(),
                            time: cells[2].innerText.trim(),
                            from: cells[3].innerText.trim()
                        });
                    }
                }
                return data;
            });
            csvHeader = "Тип;Цена;Время;Откуда\n";

        } else if (url.includes('cbr.ru')) {
            console.log("Распознан сайт ЦБ РФ. Собираю курсы валют...");
            // На сайте ЦБ курс валют обычно в таблице с классом 'data'
            results = await page.evaluate(() => {
                const rows = document.querySelectorAll('table tr');
                const data = [];
                for (let i = 1; i < rows.length; i++) {
                    const cells = rows[i].querySelectorAll('td');
                    // В таблице ЦБ обычно: Цифр. код, Букв. код, Единиц, Валюта, Курс
                    if (cells.length >= 5) {
                        data.push({
                            code: cells[1].innerText.trim(),
                            name: cells[3].innerText.trim(),
                            rate: cells[4].innerText.trim()
                        });
                    }
                }
                return data;
            });
            csvHeader = "Код;Валюта;Курс\n";

        } else {
            console.log("Неизвестный сайт. Собираю весь текст...");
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

        // Формируем CSV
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

// Обработка команды /start
bot.onText(/\/start/, (msg) => {
    bot.sendMessage(msg.chat.id, "Привет! Отправь мне ссылку на страницу с транспортом (arashantransfer) или курсами валют (cbr.ru), и я спаршу данные.");
});

// Обработка ссылок
bot.on('message', (msg) => {
    const text = msg.text;
    if (text && text.startsWith('http')) {
        parseWebsite(msg.chat.id, text);
    }
});