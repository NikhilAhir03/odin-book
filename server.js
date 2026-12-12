import app from './app.js';

const PORT = Number(process.env.PORT) || 3000;

app.listen(PORT, (error) => {
  if (error) throw error;
  console.log(`Hearth is running on http://localhost:${PORT}`);
});
