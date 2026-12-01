import { mount } from './mirror.js';
import { search } from "../js/archive.js";
function openSettings(){return `<label for="in-owner">Owner</label><label for="in-token">Token</label>`}
fetch('https://api.github.com/repos/synthetic/synthetic/contents/data/planned.json');
