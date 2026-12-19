const img = document.getElementById('random-img');
const nameEl = document.getElementById('random-name');
const typesEl = document.getElementById('random-types');
const button = document.getElementById('random-btn');

const TOTAL_POKEMON = 1025;

async function showRandomPokemon() {
    const id = Math.floor(Math.random() * TOTAL_POKEMON) + 1;

    nameEl.textContent = 'Loading...';
    typesEl.textContent = '';
    button.disabled = true;

    try {
        const response = await fetch(`https://pokeapi.co/api/v2/pokemon/${id}`);
        if (!response.ok) throw new Error('Request failed: ' + response.status);
        const data = await response.json();

        const picture = data.sprites.other['official-artwork'].front_default || data.sprites.front_default;
        const name = data.name.charAt(0).toUpperCase() + data.name.slice(1);
        const types = data.types.map(t => t.type.name).join(' / ');

        img.src = picture;
        img.alt = name;
        img.hidden = false;
        nameEl.textContent = `#${data.id} ${name}`;
        typesEl.textContent = 'Type: ' + types;
    } catch (err) {
        console.error(err);
        nameEl.textContent = 'Could not load a Pokémon. Try again.';
    } finally {
        button.disabled = false;
    }
}

showRandomPokemon();
button.addEventListener('click', showRandomPokemon);