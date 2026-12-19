import express from 'express';
import mysql from 'mysql2/promise';
import Pokedex from 'pokedex-promise-v2';
import bcrypt from 'bcrypt';
import session from 'express-session';

const app = express();
const P = new Pokedex();
let holdableItems = null;

const ITEM_CATEGORIES = {
    'held-items': 'Held Items',
    'choice': 'Choice Items',
    'type-enhancement': 'Type Boosters',
    'plates': 'Plates',
    'species-specific': 'Species-Specific',
    'bad-held-items': 'Bad Held Items',
    'effort-training': 'EV Training',
    'training': 'Training'
};


const MOVE_TYPES = ['normal', 'fire', 'water', 'electric', 'grass', 'ice', 'fighting', 'poison',
    'ground', 'flying', 'psychic', 'bug', 'rock', 'ghost', 'dragon', 'dark', 'steel', 'fairy'];

const categoryCache = {};

async function itemsInCategory(category) {
    if (!categoryCache[category]) {
        const data = await P.getItemCategoryByName(category);
        categoryCache[category] = new Set(data.items.map(i => i.name));
    }
    return categoryCache[category];
}

app.set('view engine', 'ejs');
app.use(express.static('public'));

app.use(express.urlencoded({ extended: true }));

const pool = mysql.createPool({
    host: "w1h4cr5sb73o944p.cbetxkdyhwsb.us-east-1.rds.amazonaws.com",
    user: "h0ffvyi59e6grrqe",
    password: "r6xaiabyag6shdly",
    database: "ganauoglop98hv4t",
    connectionLimit: 10,
    waitForConnections: true,
    connectTimeout: 30000,
    enableKeepAlive: true
});

app.set('trust proxy', 1)
app.use(session({
    secret: 'keyboard-cat',
    resave: false,
    saveUninitialized: true,
}));

app.use((req, res, next) => {
    res.locals.userId = req.session.userId || null;
    next();
});


app.get('/', isUserAuthenticated, (req, res) => {
    res.render('home.ejs');
});


app.get('/login', (req, res) => {
    res.render('login.ejs');
});

app.get('/results', isUserAuthenticated, (req, res) => {
    res.render('results.ejs');
})


app.post('/login', async (req, res) => {
    let username = req.body.username;
    let password = req.body.password.trim();

    let checkUserQuery = `SELECT * FROM Users WHERE username = ?`;
    let params = [username];

    let [rows] = await pool.query(checkUserQuery, params);

    if (rows.length > 0 && await bcrypt.compare(password, rows[0].Password.trim())) {

        req.session.authenticated = true;
        req.session.role = 'admin';
        req.session.username = username;
        req.session.userId = rows[0].UserID;   // needed by Accounts, Teams and Items

        res.redirect('/');

    } else {

        res.render('login.ejs', { error: 'Bad' });

    }
})

app.get('/newUser', (req, res) => {
    res.render('newUser.ejs');
})

app.post('/createUser', async (req, res) => {
    let username = req.body.username;
    let password = req.body.password;

    let createUserSql = `INSERT INTO Users (username, Password)
               VALUES (?, ?)`;

    let hashedPassword = await bcrypt.hash(password, 10);

    let params = [username, hashedPassword];

    const [rows] = await pool.query(createUserSql, params);

    res.redirect('/');
});


app.get('/logOut', isUserAuthenticated, async (req, res) => {
    req.session.destroy(callBack => {
        res.redirect('/')
    });
})

app.post('/teams/new', async (req, res) => {
    if (!req.session.userId)
        return res.redirect('/login');
    const name = (req.body.teamName || 'New Team').trim().slice(0, 32);
    const [result] = await pool.query('INSERT INTO Teams (UserID, TeamName) VALUES (?, ?)', [req.session.userId, name]);
    res.redirect(`/teambuilder/${result.insertId}`);
});

app.post('/teams/:teamId/rename', async (req, res) => {
    if (!req.session.userId)
        return res.redirect('/login');
    const name = req.body.teamName.trim().slice(0, 32);
    await pool.query('UPDATE Teams SET TeamName = ? WHERE TeamID = ? AND UserID = ?', [name, req.params.teamId, req.session.userId]);
    res.redirect('/account');
});

app.post('/teams/:teamId/delete', async (req, res) => {
    if (!req.session.userId)
        return res.redirect('/login');
    await pool.query('DELETE FROM Teams WHERE TeamID = ? AND UserID = ?', [req.params.teamId, req.session.userId]);
    res.redirect('/account');
});



async function showAccount(req, res, userId) {
    const [users] = await pool.query('SELECT UserID, username FROM Users WHERE UserID = ?', [userId]);
    if (users.length === 0) return res.status(404).send('Account not found');
    const user = users[0];
    const [teams] = await pool.query('SELECT * FROM Teams WHERE UserID = ? ORDER BY DateCreated DESC', [userId]);

    let userPokemon = [];
    if (teams.length > 0) {
        try {
            [userPokemon] = await pool.query(
                'SELECT * FROM TeamPokemon WHERE TeamID IN (?) ORDER BY Slot',
                [teams.map(t => t.TeamID)]);
        } catch (err) {
            if (err.code !== 'ER_NO_SUCH_TABLE') throw err;
        }
    }
    for (const team of teams) {
        team.pokemon = userPokemon.filter(m => m.TeamID === team.TeamID);
    }

    res.render('account', {
        user,
        teams,
        isOwner: Number(req.session.userId) === user.UserID
    });
}

app.get('/account', async (req, res) => {
    if (!req.session.userId) return res.redirect('/login');
    try {
        await showAccount(req, res, req.session.userId);
    } catch (err) {
        console.error('Account page error:', err);
        res.status(500).send('Could not load the account. Please try again.');
    }
});

app.get('/account/:userId', isUserAuthenticated, async (req, res) => {
    try {
        await showAccount(req, res, req.params.userId);
    } catch (err) {
        console.error('Account page error:', err);
        res.status(500).send('Could not load the account. Please try again.');
    }
});

app.get('/pokedex', isUserAuthenticated, async (req, res) => {
    const pokedexData = await P.getPokemonsList({ limit: -1 });
    res.render('pokedex', { pokedexData });
});



app.get('/items', async (req, res) => {
    if ((req.query.teamId || req.query.slot) && !req.session.authenticated) return res.redirect('/login');

    if (!holdableItems) {
        const attr = await P.getItemAttributeByName('holdable');
        holdableItems = attr.items.map(i => i.name).sort();
    }

    const search = (req.query.search || '').trim().toLowerCase();
    const category = ITEM_CATEGORIES[req.query.category] ? req.query.category : '';
    const sort = req.query.sort === 'za' ? 'za' : 'az';

    let names = holdableItems;
    if (search) names = names.filter(n => n.includes(search.replace(/\s+/g, '-')));

    if (category) {
        const inCategory = await itemsInCategory(category);
        names = names.filter(n => inCategory.has(n));
    }

    if (sort === 'za') names = [...names].reverse();

    const perPage = 24;
    const pages = Math.max(1, Math.ceil(names.length / perPage));
    const page = Math.min(Math.max(1, Number(req.query.page) || 1), pages);
    const pageNames = names.slice((page - 1) * perPage, page * perPage);

    const details = pageNames.length ? await P.getItemByName(pageNames) : [];
    const items = details.map(d => ({
        id: d.id,
        name: d.names.find(n => n.language.name === 'en')?.name || d.name,
        img: d.sprites.default,
        desc: d.effect_entries.find(e => e.language.name === 'en')?.short_effect || ''
    }));

    const teamId = req.query.teamId;
    const slot = req.query.slot;

    res.render('items', {
        items, page, pages, search, teamId, slot,
        category, sort, categories: ITEM_CATEGORIES, total: names.length
    });
});

app.post('/items/select', async (req, res) => {
    if (!req.session.userId) return res.redirect('/login');
    const { teamId, slot, itemName } = req.body;
    await pool.query(
        `UPDATE TeamPokemon tp JOIN Teams t ON t.TeamID = tp.TeamID
            SET tp.Item = ?
          WHERE tp.TeamID = ? AND tp.Slot = ? AND t.UserID = ?`,
        [itemName, teamId, slot, req.session.userId]
    );
    res.redirect(`/teambuilder/${teamId}`);
});


app.listen(3000, () => {
    console.log("Express server running on http://localhost:3000")
});

// Use this middleware function to restrict access 
// to users in pages where they need to be logged in
function isUserAuthenticated(req, res, next) {
    if (req.session.authenticated) {
        next();
    } else {
        res.redirect('/login')
    }
}

let pokemonNames = null;

const POKEMON_TYPES = ['normal', 'fire', 'water', 'electric', 'grass', 'ice', 'fighting', 'poison', 'ground', 'flying', 'psychic', 'bug', 'rock', 'ghost', 'dragon', 'dark', 'steel', 'fairy'];

const REGIONS = {
    kanto: { label: 'Kanto', from: 1, to: 151 },
    johto: { label: 'Johto', from: 152, to: 251 },
    hoenn: { label: 'Hoenn', from: 252, to: 386 },
    sinnoh: { label: 'Sinnoh', from: 387, to: 493 },
    unova: { label: 'Unova', from: 494, to: 649 },
    kalos: { label: 'Kalos', from: 650, to: 721 },
    alola: { label: 'Alola', from: 722, to: 809 },
    galar: { label: 'Galar', from: 810, to: 905 },
    paldea: { label: 'Paldea', from: 906, to: 1025 }
};

const typeCache = {};

async function pokemonOfType(type) {
    if (!typeCache[type]) {
        const data = await P.getTypeByName(type);
        typeCache[type] = new Set(data.pokemon.map(p => p.pokemon.name));
    }
    return typeCache[type];
}

app.get('/pokemon', async (req, res) => {
    if ((req.query.teamId || req.query.slot) && !req.session.authenticated) return res.redirect('/login');

    try {
        if (!pokemonNames) {
            const list = await P.getPokemonsList({ limit: 1025, offset: 0 });
            pokemonNames = list.results.map(p => p.name);
        }

        const search = (req.query.search || '').trim().toLowerCase();
        const type = POKEMON_TYPES.includes(req.query.type) ? req.query.type : '';
        const region = REGIONS[req.query.region] ? req.query.region : '';

        let names = pokemonNames;
        if (region) names = names.slice(REGIONS[region].from - 1, REGIONS[region].to);
        if (type) {
            const ofType = await pokemonOfType(type);
            names = names.filter(n => ofType.has(n));
        }
        if (search) names = names.filter(n => n.includes(search.replace(/\s+/g, '-')));

        const perPage = 24;
        const pages = Math.max(1, Math.ceil(names.length / perPage));
        const page = Math.min(Math.max(1, Number(req.query.page) || 1), pages);
        const pageNames = names.slice((page - 1) * perPage, page * perPage);
        const details = pageNames.length ? await P.getPokemonByName(pageNames) : [];
        const pokemon = details.map(d => ({
            id: d.id,
            name: d.name,
            img: d.sprites.front_default,
            types: d.types.map(t => t.type.name).join(', ')
        }));

        const teamId = req.query.teamId || '';
        const slot = req.query.slot || '';

        res.render('pokemon', { pokemon, page, pages, search, type, region, types: POKEMON_TYPES, regions: REGIONS, teamId, slot });
    } catch (err) {
        console.error('Pokemon page error:', err);
        res.status(500).send('Could not load Pokémon. Please try again.');
    }
});

app.get('/pokemon/:name', async (req, res) => {
    if ((req.query.teamId || req.query.slot) && !req.session.authenticated) return res.redirect('/login');

    try {
        const d = await P.getPokemonByName(req.params.name.toLowerCase());
        const speciesData = await P.getPokemonSpeciesByName(d.species.name);
        const mon = {
            id: d.id,
            name: d.name,
            species: speciesData.genera.find(g => g.language.name === 'en')?.genus || '',
            img: d.sprites.front_default,
            types: d.types.map(t => ({
                name: t.type.name,
                icon: `https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/types/generation-viii/sword-shield/${t.type.url.split('/').filter(Boolean).pop()}.png`
            })),
            height: d.height / 10,
            weight: d.weight / 10,
            abilities: d.abilities.map(a => a.ability.name.replace('-', ' ')).join(', '),
            stats: d.stats.map(s => ({ name: s.stat.name.replace('-', ' '), value: s.base_stat }))
        };
        res.render('results', { mon, teamId: req.query.teamId || '', slot: req.query.slot || '' });
    } catch (err) {
        res.status(404).render('results', { mon: null });
    }
});

app.get('/moves', async (req, res) => {
    if ((req.query.teamId || req.query.slot || req.query.moveSlot || req.query.pokemonId) && !req.session.authenticated) {
        return res.redirect('/login');
    }

    try {
        const perPage = 24;
        const type = MOVE_TYPES.includes(req.query.type) ? req.query.type : '';
        const teamId = req.query.teamId || '';
        const slot = req.query.slot || '';
        const moveSlot = req.query.moveSlot || '';
        const pokemonId = req.query.pokemonId || '';
        const team = (teamId && slot && moveSlot && pokemonId) ? { teamId, slot, moveSlot, pokemonId } : null;

        let allNames = null;
        if (pokemonId) {
            const mon = await P.getPokemonByName(Number(pokemonId));
            allNames = mon.moves.map(m => m.move.name);
        }

        if (type) {
            const typeMoves = (await P.getTypeByName(type)).moves.map(m => m.name);
            allNames = allNames ? allNames.filter(n => typeMoves.includes(n)) : typeMoves;
        }

        const total = allNames ? allNames.length : (await P.getMovesList({ limit: 1, offset: 0 })).count;

        const numberOfPages = Math.max(1, Math.ceil(total / perPage));
        const pageNumber = Math.min(Math.max(1, Number(req.query.page) || 1), numberOfPages);
        const offset = (pageNumber - 1) * perPage;

        const names = allNames ? allNames.slice(offset, offset + perPage) : (await P.getMovesList({ limit: perPage, offset })).results.map(m => m.name);

        const details = names.length ? await P.getMoveByName(names) : [];
        const moves = details.map(d => ({ name: d.name, type: d.type.name, damageClass: d.damage_class.name }));

        res.render('moves.ejs', { move: null, moves, error: null, pageNumber, numberOfPages, type, team });

    } catch (err) {
        console.error('Moves page error:', err);
        res.status(500).send('Could not load moves. Please try again.');
    }
});

app.get('/searchMoves', async (req, res) => {
    if ((req.query.teamId || req.query.slot || req.query.moveSlot || req.query.pokemonId) && !req.session.authenticated) {
        return res.redirect('/login');
    }

    const moveName = req.query.moveName;
    const { teamId, slot, moveSlot, pokemonId } = req.query;
    const team = (teamId && slot && moveSlot && pokemonId) ? { teamId, slot, moveSlot, pokemonId } : null;

    try {
        const move = await P.getMoveByName(moveName);
        res.render('moves.ejs', { move, moves: [], error: null, pageNumber: 1, numberOfPages: 1, type: '', team });
    } catch (err) {
        res.render('moves.ejs', { move: null, moves: [], error: 'Move not found', pageNumber: 1, numberOfPages: 1, type: '', team });
    }
});

app.get('/teambuilder/:teamId', async (req, res) => {
    if (!req.session.userId) return res.redirect('/login');
    try {
        const [teams] = await pool.query(
            'SELECT * FROM Teams WHERE TeamID = ? AND UserID = ?',
            [req.params.teamId, req.session.userId]);
        if (teams.length === 0) return res.status(404).send('Team not found');

        const team = teams[0];
        try {
            [team.pokemon] = await pool.query(
                'SELECT * FROM TeamPokemon WHERE TeamID = ? ORDER BY Slot', [team.TeamID]);
        } catch (err) {
            if (err.code !== 'ER_NO_SUCH_TABLE') throw err;
            team.pokemon = [];
        }
        res.render('teambuilder', { team });
    } catch (err) {
        console.error('Team builder error:', err);
        res.status(500).send('Could not load the team. Please try again.');
    }
});

app.post('/teambuilder/:teamId/remove', async (req, res) => {
    if (!req.session.userId) return res.redirect('/login');
    await pool.query(
        `DELETE tp FROM TeamPokemon tp JOIN Teams t ON t.TeamID = tp.TeamID
          WHERE tp.TeamID = ? AND tp.Slot = ? AND t.UserID = ?`,
        [req.params.teamId, req.body.slot, req.session.userId]);
    res.redirect(`/teambuilder/${req.params.teamId}`);
});

app.post('/pokemon/select', async (req, res) => {
    if (!req.session.userId) return res.redirect('/login');
    const { teamId, slot, pokemonId } = req.body;
    const slotNum = Number(slot);
    if (!(slotNum >= 1 && slotNum <= 6)) return res.status(400).send('Bad slot');

    const [owned] = await pool.query(
        'SELECT TeamID FROM Teams WHERE TeamID = ? AND UserID = ?', [teamId, req.session.userId]);
    if (owned.length === 0) return res.status(404).send('Team not found');

    const d = await P.getPokemonByName(Number(pokemonId));
    const type = d.types[0].type.name;
    const secType = d.types[1]?.type.name || null;

    const [existing] = await pool.query(
        'SELECT 1 FROM TeamPokemon WHERE TeamID = ? AND Slot = ?', [teamId, slotNum]);

    if (existing.length > 0) {
        await pool.query(
            `UPDATE TeamPokemon
                SET Pokemonid = ?, Name = ?, Type = ?, SecType = ?,
                    Move1 = NULL, Move2 = NULL, Move3 = NULL, Move4 = NULL, Item = NULL
              WHERE TeamID = ? AND Slot = ?`,
            [d.id, d.name, type, secType, teamId, slotNum]);
    } else {
        await pool.query(
            `INSERT INTO TeamPokemon (TeamID, Slot, Pokemonid, Name, Type, SecType)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [teamId, slotNum, d.id, d.name, type, secType]);
    }
    res.redirect(`/teambuilder/${teamId}`);
});

app.post('/moves/select', async (req, res) => {
    if (!req.session.userId) return res.redirect('/login');
    const { teamId, slot, moveName } = req.body;
    const moveSlot = Number(req.body.moveSlot);
    if (![1, 2, 3, 4].includes(moveSlot)) return res.status(400).send('Bad move slot');

    await pool.query(
        `UPDATE TeamPokemon tp JOIN Teams t ON t.TeamID = tp.TeamID
            SET tp.Move${moveSlot} = ?
          WHERE tp.TeamID = ? AND tp.Slot = ? AND t.UserID = ?`,
        [moveName, teamId, slot, req.session.userId]);
    res.redirect(`/teambuilder/${teamId}`);
});