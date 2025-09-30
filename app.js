import express from 'express';
import dotenv from 'dotenv';
import axios from 'axios';

dotenv.config();
const app = express();
const PORT = process.env.PORT || 3000;
const API_KEY = process.env.API_KEY;

app.use(express.json());

app.post('/webhook', (req, res) => {
    try {
        const params = (req.body.queryResult && req.body.queryResult.parameters) || {};
        let city = params.city || params['geo-city'] || params.any || null;
        if (Array.isArray(city)) city = city[0];

        // Check for forecast request with date / keywords
        const date = params.date || params['date-time'] || null;
        const isForecastRequest = date || params.forecast ||
            (req.body.queryResult?.queryText &&
                req.body.queryResult.queryText.toLowerCase().includes('forecast'));

        if (!city) {
            return res.json({ fulfillmentText: 'Which city would you like the weather for?' });
        }

        // Handle forecast request (aggregate next 5 days)
        if (isForecastRequest) {
            // Use 5-day / 3-hour forecast endpoint
            axios.get(`https://api.openweathermap.org/data/2.5/forecast?q=${encodeURIComponent(city)}&units=metric&appid=${API_KEY}`)
                .then(response => {
                    const data = response.data;
                    if (!data.list || !Array.isArray(data.list)) {
                        return res.json({ fulfillmentText: `Sorry, I couldn't get the forecast for ${city}.` });
                    }

                    const timezoneOffset = (data.city && data.city.timezone) ? data.city.timezone : 0; // seconds

                    // Group entries by local date (YYYY-MM-DD)
                    const byDay = {};
                    data.list.forEach(entry => {
                        const localTs = (entry.dt + timezoneOffset); // seconds
                        const d = new Date(localTs * 1000);
                        const dayKey = d.toISOString().split('T')[0];
                        if (!byDay[dayKey]) byDay[dayKey] = [];
                        byDay[dayKey].push(entry);
                    });

                    // Build summaries for each day
                    const dayKeys = Object.keys(byDay).sort();
                    const summaries = dayKeys.slice(0, 5).map(dayKey => {
                        const entries = byDay[dayKey];
                        let minTemp = Infinity;
                        let maxTemp = -Infinity;
                        const descriptionCounts = {};

                        entries.forEach(e => {
                            const main = e.main || {};
                            if (typeof main.temp_min === 'number') minTemp = Math.min(minTemp, main.temp_min);
                            if (typeof main.temp_max === 'number') maxTemp = Math.max(maxTemp, main.temp_max);
                            const desc = (e.weather && e.weather[0] && e.weather[0].description) || 'unknown conditions';
                            descriptionCounts[desc] = (descriptionCounts[desc] || 0) + 1;
                        });

                        if (minTemp === Infinity) minTemp = 'N/A';
                        if (maxTemp === -Infinity) maxTemp = 'N/A';

                        // Pick most frequent description
                        let dominantDesc = 'unknown conditions';
                        let bestCount = -1;
                        Object.entries(descriptionCounts).forEach(([desc, count]) => {
                            if (count > bestCount) { bestCount = count; dominantDesc = desc; }
                        });

                        const dateObj = new Date((Date.parse(dayKey + 'T00:00:00Z'))); // use UTC date string
                        const readable = dateObj.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });

                        return { dayKey, readable, minTemp, maxTemp, description: dominantDesc };
                    });

                    if (!summaries.length) {
                        return res.json({ fulfillmentText: `Sorry, I couldn't generate a forecast for ${city}.` });
                    }

                    let forecastText = `Here's the forecast for the next ${summaries.length} days in ${city}:\n\n`;
                    summaries.forEach(s => {
                        forecastText += `${s.readable}: ${s.minTemp}°C - ${s.maxTemp}°C, ${s.description}\n`;
                    });

                    return res.json({ fulfillmentText: forecastText.trim() });
                })
                .catch(err => {
                    console.error('Error fetching forecast data:', err?.response?.data || err.message || err);
                    return res.status(500).json({ fulfillmentText: 'Error fetching forecast data' });
                });
        } else {
            // Current weather
            axios.get(`https://api.openweathermap.org/data/2.5/weather?q=${encodeURIComponent(city)}&units=metric&appid=${API_KEY}`)
                .then(response => {
                    const weather = response.data;
                    const temp = weather.main?.temp;
                    const description = weather.weather && weather.weather[0]?.description;
                    return res.json({ fulfillmentText: `The current temperature in ${city} is ${temp}°C with ${description}.` });
                })
                .catch(error => {
                    console.error('Error fetching weather data:', error?.response?.data || error.message || error);
                    return res.status(500).json({ fulfillmentText: 'Error fetching weather data' });
                });
        }

    } catch (error) {
        console.error('Error handling webhook:', error);
        return res.status(500).json({ fulfillmentText: 'Internal server error' });
    }
});

app.listen(PORT, () => {
    console.log(`Server is running on port http://localhost:${PORT}`);
});