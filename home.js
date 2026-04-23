// home.js - Enhanced JavaScript for magazine-style home page

document.addEventListener('DOMContentLoaded', function() {
    // Check if user is logged in
    const currentUser = normalizeCurrentUserRole();
    if (!currentUser) {
        window.location.href = 'index.html';
        return;
    }

    // Reduce non-essential animations site-wide (per user request)
    try {
        document.body.classList.add('reduced-animations');
    } catch (err) {
        console.warn('Failed to add reduced-animations class', err);
    }

    // Initialize magazine functionality
    initializeMagazine(currentUser);
});

function isTechWriterRole(user) {
    if (!user) return false;
    const normalized = String(user.role || '').trim().toLowerCase();
    return normalized === 'tech writer' || Boolean(user.authorId);
}

function normalizeCurrentUserRole() {
    const currentUser = JSON.parse(localStorage.getItem('currentUser'));
    if (!currentUser) return null;

    if (isTechWriterRole(currentUser) && currentUser.role !== 'Tech Writer') {
        const updatedCurrentUser = { ...currentUser, role: 'Tech Writer' };
        safeSetStorage('currentUser', updatedCurrentUser);

        const users = JSON.parse(localStorage.getItem('users')) || [];
        const userIndex = users.findIndex(u => u.id === currentUser.id);
        if (userIndex > -1) {
            users[userIndex] = { ...users[userIndex], role: 'Tech Writer' };
            safeSetStorage('users', users);
        }
        return updatedCurrentUser;
    }

    return currentUser;
}

function safeSetStorage(key, value) {
    try {
        localStorage.setItem(key, JSON.stringify(value));
        return true;
    } catch (err) {
        console.error(`[storage] Failed to save "${key}"`, err);
        if (typeof showToast === 'function') {
            showToast('Storage penuh. Hapus sebagian data/gambar lama lalu coba lagi.', 'warning');
        }
        return false;
    }
}

function getAllArticles() {
    return JSON.parse(localStorage.getItem('articles')) || [];
}

function normalizeId(id) {
    return String(id);
}

function getMyArticles(currentUser) {
    const articles = getAllArticles();
    return articles.filter(article =>
        article.authorId === currentUser.id || article.author === currentUser.username
    );
}

function initializeMagazine(currentUser) {
    // Sync articles dengan user yang login
    syncArticlesWithCurrentUser(currentUser);

    // Setup listeners first so navbar/profile/logout remain responsive
    // even if rendering content hits malformed data.
    setupMagazineEventListeners(currentUser);

    // Initialize UI dengan gaya majalah
    initializeMagazineUI(currentUser);

    try {
        // Render articles dengan layout majalah
        renderMagazineArticles();
    } catch (err) {
        console.error('[initializeMagazine] renderMagazineArticles failed', err);
    }

    try {
        // Update statistics
        updateMagazineStats();
    } catch (err) {
        console.error('[initializeMagazine] updateMagazineStats failed', err);
    }
    
    // Initialize animations
    initializeAnimations();
    
    // FALLBACK: Force rebuild user articles jika tidak ada
    setTimeout(() => {
        const userArticles = JSON.parse(localStorage.getItem('userArticles')) || {};
        const myArticles = userArticles[currentUser.username] || [];
        if (myArticles.length === 0) {
            console.log('[initializeMagazine] No articles found in userArticles, attempting force rebuild...');
            forceRebuildUserArticles(currentUser);
            // Re-render sidebar dengan data yang sudah di-rebuild
            setTimeout(() => {
                const sidebar = document.getElementById('profileSidebar');
                if (sidebar && sidebar.classList.contains('open')) {
                    updateSidebar();
                }
            }, 100);
        }
    }, 500);
    
    // Auto-refresh sidebar when page regains focus (e.g., after reading an article)
    document.addEventListener('visibilitychange', function() {
        if (!document.hidden) {
            const sidebar = document.getElementById('profileSidebar');
            if (sidebar && sidebar.classList.contains('open')) {
                updateSidebar();
            }
        }
    });
    
    // Also refresh sidebar on window focus
    window.addEventListener('focus', function() {
        const sidebar = document.getElementById('profileSidebar');
        if (sidebar && sidebar.classList.contains('open')) {
            updateSidebar();
        }
    });

    // Listen for bookmark updates from other pages/tabs via BroadcastChannel
    if ('BroadcastChannel' in window) {
        try {
            const bc = new BroadcastChannel('revtech-channel');
            bc.addEventListener('message', (ev) => {
                if (ev.data && ev.data.type === 'bookmarks-updated') {
                    console.log('Received bookmarks-updated broadcast, refreshing sidebar');
                    updateSidebar();
                }
            });
        } catch (err) {
            console.warn('BroadcastChannel init failed', err);
        }
    }

    // Fallback: listen to storage events (works across tabs)
    window.addEventListener('storage', function(e) {
        if (e.key === 'userBookmarks') {
            console.log('Storage event for userBookmarks detected, refreshing sidebar');
            updateSidebar();
        }
    });
}

// Load runtime config if present (skip fetch for file:// to avoid CORS noise)
if (window.location.protocol !== 'file:') {
    fetch('./config.json').then(resp => {
        if (resp.ok) return resp.json();
        throw new Error('No config');
    }).then(cfg => {
        console.log('Loaded app config:', cfg);
        window.appConfig = cfg;
    }).catch(() => {
        console.warn('App config not found or failed to load; using defaults.');
        window.appConfig = window.appConfig || { models: { default: null, enabled: [] } };
    });
} else {
    window.appConfig = window.appConfig || { models: { default: null, enabled: [] } };
}

// ==================== UTILITY FUNCTIONS ====================

/**
 * Force rebuild userArticles from main articles list
 * Use this if articles are not showing in "My Articles" sidebar
 */
function forceRebuildUserArticles(currentUser) {
    console.log('[forceRebuildUserArticles] Starting full rebuild for user:', currentUser.username);
    
    const allArticles = JSON.parse(localStorage.getItem('articles')) || [];
    const userArticles = JSON.parse(localStorage.getItem('userArticles')) || {};
    
    // Find all articles by this user
    const myArticles = allArticles.filter(article => 
        article.author === currentUser.username || article.authorId === currentUser.id
    );
    
    console.log('[forceRebuildUserArticles] Found', myArticles.length, 'articles for user:', currentUser.username);
    
    // Rebuild userArticles entry
    // Store only IDs to avoid localStorage overflow from duplicated article/image payloads.
    userArticles[currentUser.username] = myArticles.map(article => article.id);
    safeSetStorage('userArticles', userArticles);
    
    console.log('[forceRebuildUserArticles] Rebuilt userArticles[' + currentUser.username + ']:', userArticles[currentUser.username]);
    
    return myArticles;
}

function syncArticlesWithCurrentUser(currentUser) {
    const articles = JSON.parse(localStorage.getItem('articles')) || [];
    
    console.log('=== SYNC: Current User ===', currentUser);
    console.log('=== SYNC: Before Sync - All Articles ===', articles);

    // Update authorId untuk artikel yang dibuat oleh user ini
    const updatedArticles = articles.map(article => {
        if (article.author === currentUser.username && article.authorId !== currentUser.id) {
            console.log(`Fixing article: "${article.title}" - updating authorId from ${article.authorId} to ${currentUser.id}`);
            return {
                ...article,
                authorId: currentUser.id
            };
        }
        return article;
    });

    // Simpan articles yang sudah di-update
    safeSetStorage('articles', updatedArticles);

    // Update userArticles
    const myArticles = updatedArticles.filter(article => 
        article.authorId === currentUser.id || 
        article.author === currentUser.username
    );

    console.log('=== SYNC: My Articles Found ===', myArticles);

    const userArticles = JSON.parse(localStorage.getItem('userArticles')) || {};
    userArticles[currentUser.username] = myArticles.map(article => article.id);
    safeSetStorage('userArticles', userArticles);

    console.log('=== SYNC: After Sync - User Articles ===', userArticles[currentUser.username]);
    
    // CRITICAL FIX: Force re-check karena ada delay di rendering
    // Pastikan tab ditampilkan jika ada artikel
    if (myArticles.length > 0) {
        setTimeout(() => {
            const tab = document.getElementById('sidebarMyArticlesTab');
            if (tab) {
                tab.style.display = 'flex';
                console.log('[syncArticlesWithCurrentUser] Force showing My Articles tab - found', myArticles.length, 'articles');
            }
        }, 100);
    }
}

function initializeMagazineUI(currentUser) {
    // Update header dengan informasi user
    document.getElementById('headerUsername').textContent = currentUser.username;
    document.getElementById('profileToggle').style.display = 'flex';
    document.getElementById('logoutLink').style.display = 'flex';
    
    // Determine user's own articles from storage
    let myArticles = getMyArticles(currentUser);
    const userArticles = JSON.parse(localStorage.getItem('userArticles')) || {};

    console.log('[initializeMagazineUI] DEBUG BEFORE CONSISTENCY CHECK:');
    console.log('  - currentUser:', currentUser);
    console.log('  - currentUser.username:', currentUser.username);
    console.log('  - currentUser.id:', currentUser.id);
    console.log('  - currentUser.role:', currentUser.role);
    console.log('  - userArticles (all):', userArticles);
    console.log('  - myArticles (for current user):', myArticles);
    console.log('  - myArticles.length:', myArticles.length);

    // CRITICAL FIX: Jika userArticles belum ada, rebuild dari articles list
    console.log('[initializeMagazineUI] DEBUG AFTER CONSISTENCY CHECK:');
    console.log('  - myArticles.length:', myArticles.length);

    // Tampilkan tombol create article hanya untuk Tech Writer
    if (isTechWriterRole(currentUser)) {
        document.getElementById('createArticleBtn').style.display = 'flex';
    }

    // Tampilkan tab "My Articles" jika user adalah Tech Writer atau sudah memiliki artikel
    if (isTechWriterRole(currentUser) || myArticles.length > 0) {
        console.log('[initializeMagazineUI] Showing My Articles tab (is writer = ' + isTechWriterRole(currentUser) + ', has articles = ' + (myArticles.length > 0) + ')');
        document.getElementById('sidebarMyArticlesTab').style.display = 'flex';
    } else {
        console.log('[initializeMagazineUI] Hiding My Articles tab');
        document.getElementById('sidebarMyArticlesTab').style.display = 'none';
    }

    // Update sidebar info
    updateSidebarInfo(currentUser);
}

function updateSidebarInfo(currentUser) {
    document.getElementById('sidebarName').textContent = currentUser.username;
    // Show user/author ID directly under the username
    const sidebarIdEl = document.getElementById('sidebarId');
    if (sidebarIdEl) sidebarIdEl.textContent = `ID: ${currentUser.id || '—'}`;
    // Display only email, not ID (for privacy)
    document.getElementById('sidebarEmail').textContent = currentUser.email || `${currentUser.username}@example.com`;
    
    const roleBadge = document.getElementById('sidebarRole');
    const roleDisplay = isTechWriterRole(currentUser) ? 'Tech Writer' : 'Reader';
    roleBadge.textContent = roleDisplay;
    roleBadge.className = `role-badge ${isTechWriterRole(currentUser) ? 'role-techwriter' : 'role-reader'}`;
    
    // Update avatar in sidebar and header
    const userProfiles = JSON.parse(localStorage.getItem('userProfiles')) || {};
    const userProfile = userProfiles[currentUser.username];
    const sidebarAvatar = document.getElementById('sidebarAvatar');
    const headerAvatar = document.getElementById('headerAvatar');
    
    if (userProfile && userProfile.avatar) {
        // Update sidebar avatar
        sidebarAvatar.innerHTML = '';
        const img = document.createElement('img');
        img.src = userProfile.avatar;
        img.alt = 'Profile Avatar';
        sidebarAvatar.appendChild(img);
        
        // Update header avatar
        if (headerAvatar) {
            headerAvatar.innerHTML = '';
            const headerImg = document.createElement('img');
            headerImg.src = userProfile.avatar;
            headerImg.alt = 'Profile Avatar';
            headerAvatar.appendChild(headerImg);
        }
    } else {
        sidebarAvatar.innerHTML = '<i class="fas fa-user" aria-hidden="true"></i>';
        if (headerAvatar) {
            headerAvatar.innerHTML = '<i class="fas fa-user-circle"></i>';
        }
    }
}

function setupMagazineEventListeners(currentUser) {
    // Search functionality dengan debounce
    const searchInput = document.getElementById('searchInput');
    let searchTimeout;
    searchInput.addEventListener('input', function() {
        clearTimeout(searchTimeout);
        searchTimeout = setTimeout(() => {
            renderMagazineArticles();
        }, 300);
    });

    // Search button
    document.querySelector('.search-btn').addEventListener('click', renderMagazineArticles);

    // Category filter
    document.getElementById('categoryFilter').addEventListener('change', renderMagazineArticles);

    // Sidebar toggle
    document.getElementById('profileToggle').addEventListener('click', function(e) {
        e.preventDefault();
        toggleSidebar();
    });

    document.getElementById('closeSidebar').addEventListener('click', function() {
        toggleSidebar();
    });

    // Sidebar menu items
    document.querySelectorAll('.sidebar-menu-item').forEach(item => {
        item.addEventListener('click', function() {
            document.querySelectorAll('.sidebar-menu-item').forEach(i => i.classList.remove('active'));
            this.classList.add('active');
            
            // Show corresponding section
            // Data attributes should directly map to section IDs by appending "SidebarSection"
            // Examples: "bookmarks" -> "bookmarksSidebarSection"
            //           "myArticles" -> "myArticlesSidebarSection"
            //           "history" -> "historySidebarSection"
            const section = this.dataset.section;
            const sectionId = section + 'SidebarSection';
            
            console.log('[Sidebar Menu] Switching to section:', {
                dataSection: section,
                generatedId: sectionId
            });
            
            document.querySelectorAll('.sidebar-section').forEach(sec => sec.classList.remove('active'));
            const sectionEl = document.getElementById(sectionId);
            if (sectionEl) {
                sectionEl.classList.add('active');
                console.log('✅ Section activated:', sectionId);
            } else {
                console.warn('❌ Section element not found:', sectionId);
            }
        });
    });

    // Logout
    document.getElementById('logoutLink').addEventListener('click', function(e) {
        e.preventDefault();
        showLogoutConfirmation();
    });

    // Edit profile
    document.getElementById('editProfileBtn').addEventListener('click', function() {
        document.getElementById('editProfileModal').style.display = 'block';
        loadProfileData(currentUser);
    });

    // Close modal
    document.querySelectorAll('.close, .close-modal').forEach(btn => {
        btn.addEventListener('click', function() {
            document.getElementById('editProfileModal').style.display = 'none';
        });
    });

    // Delete account
    document.getElementById('deleteAccountBtn').addEventListener('click', function() {
        deleteAccount(currentUser);
    });

    // Delete all articles
    document.getElementById('deleteAllArticlesBtn').addEventListener('click', function() {
        deleteAllMyArticles(currentUser);
    });

    // Avatar upload
    document.getElementById('editAvatarBtn').addEventListener('click', function() {
        document.getElementById('avatarInput').click();
    });

    // Upload photo button in modal
    document.getElementById('uploadPhotoBtn').addEventListener('click', function(e) {
        e.preventDefault();
        document.getElementById('avatarInput').click();
    });

    document.getElementById('avatarInput').addEventListener('change', function(e) {
        handleAvatarUpload(e, currentUser);
        // Reset input so same file can be selected again
        this.value = '';
    });

    // Allow clicking the header avatar and sidebar avatar to upload a profile picture
    const headerAvatarEl = document.getElementById('headerAvatar');
    const sidebarAvatarEl = document.getElementById('sidebarAvatar');
    const avatarInputEl = document.getElementById('avatarInput');
    
    // Helper function to trigger file input click
    const triggerAvatarUpload = function(e) {
        if (e) {
            e.preventDefault();
            e.stopPropagation();
            e.stopImmediatePropagation();
        }
        avatarInputEl.click();
    };
    
    if (headerAvatarEl) {
        headerAvatarEl.style.cursor = 'pointer';
        // Use capture phase to intercept before other handlers
        headerAvatarEl.addEventListener('click', triggerAvatarUpload, true);
    }
    if (sidebarAvatarEl) {
        sidebarAvatarEl.style.cursor = 'pointer';
        sidebarAvatarEl.addEventListener('click', triggerAvatarUpload);
    }

    // Edit profile form
    document.getElementById('editProfileForm').addEventListener('submit', function(e) {
        e.preventDefault();
        handleEditProfile(currentUser);
    });

    // Close modal when clicking outside
    window.addEventListener('click', function(e) {
        if (e.target === document.getElementById('editProfileModal')) {
            document.getElementById('editProfileModal').style.display = 'none';
        }
    });

    // Keyboard shortcuts
    document.addEventListener('keydown', function(e) {
        // Ctrl/Cmd + K untuk search
        if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
            e.preventDefault();
            searchInput.focus();
        }
        
        // Escape untuk close sidebar
        if (e.key === 'Escape') {
            const sidebar = document.getElementById('profileSidebar');
            if (sidebar.classList.contains('open')) {
                toggleSidebar();
            }
        }
    });
}

function renderMagazineArticles() {
    const searchTerm = document.getElementById('searchInput').value.toLowerCase();
    const category = document.getElementById('categoryFilter').value;
    const articles = JSON.parse(localStorage.getItem('articles')) || [];
    let filteredArticles = articles;

    // Apply search filter
    if (searchTerm) {
        filteredArticles = filteredArticles.filter(article => 
            String(article.title || '').toLowerCase().includes(searchTerm) ||
            String(article.excerpt || '').toLowerCase().includes(searchTerm) ||
            String(article.author || '').toLowerCase().includes(searchTerm) ||
            String(article.content || '').toLowerCase().includes(searchTerm)
        );
    }

    // Apply category filter
    if (category) {
        filteredArticles = filteredArticles.filter(article => article.category === category);
    }

    const container = document.getElementById('articlesContainer');
    const emptyState = document.getElementById('emptyState');
    
    if (filteredArticles.length === 0) {
        container.innerHTML = '';
        emptyState.style.display = 'block';
        return;
    }

    emptyState.style.display = 'none';
    container.innerHTML = '';

    const currentUser = JSON.parse(localStorage.getItem('currentUser'));
    const userBookmarks = JSON.parse(localStorage.getItem('userBookmarks')) || {};
    const currentBookmarks = userBookmarks[currentUser.username] || [];

    // Add animation delay for staggered appearance
    filteredArticles.forEach((article, index) => {
        const articleId = normalizeId(article.id);
        const isBookmarked = currentBookmarks.some(bm => normalizeId(bm.id) === articleId);
        const isMyArticle = normalizeId(article.authorId) === normalizeId(currentUser.id);

        const categoryNames = {
            'ai': 'Artificial Intelligence',
            'motorcycle': 'Motorcycle',
            'ev': 'Electric Vehicles',
            'vehicles': 'Vehicles',
            'web': 'Web Development',
            'security': 'Cybersecurity',
            'hardware': 'Hardware',
            'cloud': 'Cloud Computing',
            'iot': 'Internet of Things'
        };
        const safeCategory = article.category || 'general';
        const categoryName = categoryNames[safeCategory] || safeCategory.charAt(0).toUpperCase() + safeCategory.slice(1);

        const articleCard = document.createElement('div');
        articleCard.className = 'magazine-card fade-in';
        // remove staggered delays to reduce animation noise
        articleCard.style.animationDelay = '';
        
        articleCard.innerHTML = `
            <div class="magazine-image">
                ${article.image ? 
                    `<img src="${article.image}" alt="${article.title}" loading="lazy">` : 
                    `<div class="category-placeholder">${categoryName}</div>`
                }
                
            </div>
            <div class="magazine-content">
                <h3 class="magazine-title">${article.title || 'Untitled Article'}</h3>
                <p class="magazine-excerpt">${article.excerpt || String(article.content || '').slice(0, 150)}</p>
                <div class="magazine-meta">
                    <span class="author">By ${article.author || 'Unknown author'}</span>
                    <span class="date">${formatArticleDate(article.date)}</span>
                </div>
                <div class="article-actions">
                    <button class="btn btn-primary" onclick='viewArticle(${JSON.stringify(article.id)})' aria-label="Read article">
                        <i class="fas fa-book-open"></i>
                        Read Article
                    </button>
                    <button class="bookmark-btn ${isBookmarked ? 'bookmarked' : ''}" 
                            onclick='toggleBookmarkFromList(${JSON.stringify(article.id)})' 
                            aria-label="${isBookmarked ? 'Remove bookmark' : 'Bookmark article'}">
                        <i class="fas fa-bookmark"></i>
                    </button>
                    ${isMyArticle ? `
                        <button class="btn btn-outline btn-sm" onclick='editArticleFromList(${JSON.stringify(article.id)})' 
                                title="Edit Article" aria-label="Edit article">
                            <i class="fas fa-edit"></i>
                        </button>
                    ` : ''}
                </div>
            </div>
        `;
        container.appendChild(articleCard);
    });
}

function formatArticleDate(dateString) {
    const date = new Date(dateString);
    const now = new Date();
    const diffTime = Math.abs(now - date);
    const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
    
    if (diffDays === 1) return 'Yesterday';
    if (diffDays < 7) return `${diffDays} days ago`;
    if (diffDays < 30) return `${Math.floor(diffDays / 7)} weeks ago`;
    
    return date.toLocaleDateString('en-US', { 
        year: 'numeric', 
        month: 'short', 
        day: 'numeric' 
    });
}

function updateMagazineStats() {
    const articles = JSON.parse(localStorage.getItem('articles')) || [];
    const categories = new Set(articles.map(article => article.category));
    const authors = new Set(articles.map(article => article.authorId));
    const articleCountEl = document.getElementById('articleCount');
    const categoryCountEl = document.getElementById('categoryCount');
    const authorCountEl = document.getElementById('authorCount');

    if (articleCountEl) articleCountEl.textContent = articles.length;
    if (categoryCountEl) categoryCountEl.textContent = categories.size;
    if (authorCountEl) authorCountEl.textContent = authors.size;
}

function toggleSidebar() {
    const sidebar = document.getElementById('profileSidebar');
    const mainContent = document.getElementById('mainContent');
    const isOpen = sidebar.classList.toggle('open');
    
    // Add overlay when sidebar is open
    if (isOpen) {
        createSidebarOverlay();
        updateSidebar();
    } else {
        removeSidebarOverlay();
    }
    
    sidebar.setAttribute('aria-hidden', !isOpen);
}

function createSidebarOverlay() {
    const overlay = document.createElement('div');
    overlay.className = 'sidebar-overlay';
    overlay.style.cssText = `
        position: fixed;
        top: 0;
        left: 0;
        width: 100%;
        height: 100%;
        background: rgba(0, 0, 0, 0.5);
        z-index: 1999;
        backdrop-filter: blur(2px);
    `;
    overlay.addEventListener('click', toggleSidebar);
    document.body.appendChild(overlay);
}

function removeSidebarOverlay() {
    const overlay = document.querySelector('.sidebar-overlay');
    if (overlay) {
        overlay.remove();
    }
}

function updateSidebar() {
    const currentUser = JSON.parse(localStorage.getItem('currentUser'));
    if (!currentUser) return;

    updateSidebarInfo(currentUser);
    renderSidebarBookmarks(currentUser);
    renderSidebarHistory(currentUser);
    renderSidebarMyArticles(currentUser);
    
    // Show/hide delete all articles button
    const myArticles = getMyArticles(currentUser);
    document.getElementById('deleteAllArticlesBtn').style.display = myArticles.length > 0 ? 'block' : 'none';
}

function renderSidebarBookmarks(currentUser) {
    const list = document.getElementById('sidebarBookmarksList');
    const userBookmarks = JSON.parse(localStorage.getItem('userBookmarks')) || {};
    const bookmarks = userBookmarks[currentUser.username] || [];
    // Debug logs to help track bookmark sync issues
    console.log('renderSidebarBookmarks called for user:', currentUser && currentUser.username);
    console.log('userBookmarks (raw):', userBookmarks);
    console.log('bookmarks for current user:', bookmarks);
    
    if (bookmarks.length === 0) {
        list.innerHTML = `
            <div class="empty-state-sidebar">
                <i class="fas fa-bookmark"></i>
                <p>No bookmarks yet</p>
            </div>
        `;
        return;
    }
    
    list.innerHTML = '';
    bookmarks.slice(0, 5).forEach(bookmark => {
        const item = document.createElement('div');
        item.className = 'sidebar-item slide-in-right';
        item.innerHTML = `
            <div class="sidebar-item-title">${bookmark.title}</div>
            <div class="sidebar-item-meta">By ${bookmark.author} • ${formatArticleDate(bookmark.date)}</div>
            <div class="sidebar-item-actions">
                <button class="btn btn-secondary btn-sm" onclick="viewArticle(${bookmark.id})">
                    <i class="fas fa-book-open"></i>
                    Read
                </button>
                <button class="btn btn-danger btn-sm" onclick="removeBookmarkFromSidebar(${bookmark.id})">
                    <i class="fas fa-trash"></i>
                    Remove
                </button>
            </div>
        `;
        list.appendChild(item);
    });
}

function renderSidebarHistory(currentUser) {
    const list = document.getElementById('sidebarHistoryList');
    const userHistory = JSON.parse(localStorage.getItem('userHistory')) || {};
    const history = userHistory[currentUser.username] || [];
    
    console.log('=== RENDER HISTORY ===', {
        currentUser: currentUser.username,
        userHistory: userHistory,
        history: history
    });
    
    if (history.length === 0) {
        list.innerHTML = `
            <div class="empty-state-sidebar">
                <i class="fas fa-history"></i>
                <p>No reading history yet</p>
            </div>
        `;
        return;
    }
    
    list.innerHTML = '';
    history.slice(0, 5).forEach(item => {
        const historyItem = document.createElement('div');
        historyItem.className = 'sidebar-item slide-in-right';
        historyItem.innerHTML = `
            <div class="sidebar-item-title">${item.title}</div>
            <div class="sidebar-item-meta">By ${item.author} • ${formatArticleDate(item.viewedAt)}</div>
            <div class="sidebar-item-actions">
                <button class="btn btn-secondary btn-sm" onclick="viewArticle(${item.id})">
                    <i class="fas fa-book-open"></i>
                    Read Again
                </button>
            </div>
        `;
        list.appendChild(historyItem);
    });
}

function renderSidebarMyArticles(currentUser) {
    const list = document.getElementById('sidebarMyArticlesList');
    
    // SAFETY CHECK: Jika element tidak ada, skip
    if (!list) {
        console.warn('[renderSidebarMyArticles] Element sidebarMyArticlesList not found!');
        return;
    }
    
    const userArticles = JSON.parse(localStorage.getItem('userArticles')) || {};
    const myArticles = getMyArticles(currentUser);
    
    console.log('=== RENDER MY ARTICLES ===', {
        currentUser_username: currentUser.username,
        currentUser_id: currentUser.id,
        currentUser_role: currentUser.role,
        userArticles_keys: Object.keys(userArticles),
        userArticles_all: userArticles,
        myArticles: myArticles,
        myArticles_length: myArticles.length
    });
    
    if (myArticles.length === 0) {
        list.innerHTML = `
            <div class="empty-state-sidebar">
                <i class="fas fa-newspaper"></i>
                <p>You haven't created any articles yet</p>
            </div>
        `;
        return;
    }
    
    list.innerHTML = '';
    myArticles.slice(0, 5).forEach(article => {
        const item = document.createElement('div');
        item.className = 'sidebar-item slide-in-right';
        item.innerHTML = `
            <div class="sidebar-item-title">${article.title}</div>
            <div class="sidebar-item-meta">Published on ${formatArticleDate(article.date)}</div>
            <div class="sidebar-item-actions">
                <button class="btn btn-secondary btn-sm" onclick="viewArticle(${article.id})">
                    <i class="fas fa-eye"></i>
                    View
                </button>
                <button class="btn btn-outline btn-sm" onclick="editArticleFromSidebar(${article.id})">
                    <i class="fas fa-edit"></i>
                    Edit
                </button>
                <button class="btn btn-danger btn-sm" onclick="deleteMyArticleFromSidebar(${article.id})">
                    <i class="fas fa-trash"></i>
                    Delete
                </button>
            </div>
        `;
        list.appendChild(item);
    });
}

function initializeAnimations() {
    // Add intersection observer for scroll animations
    const observer = new IntersectionObserver((entries) => {
        entries.forEach(entry => {
            if (entry.isIntersecting) {
                entry.target.classList.add('fade-in');
            }
        });
    }, { threshold: 0.1 });

    // Observe all magazine cards
    document.querySelectorAll('.magazine-card').forEach(card => {
        observer.observe(card);
    });
}

function animateBreakingNews() {
    const breakingNews = document.getElementById('breakingNews');
    if (breakingNews) {
        breakingNews.style.animation = 'shimmer 3s infinite';
    }
}

function showLogoutConfirmation() {
    if (confirm('Are you sure you want to logout?')) {
        localStorage.removeItem('currentUser');
        showToast('Logged out successfully', 'info');
        setTimeout(() => {
            window.location.href = 'index.html';
        }, 1000);
    }
}

// ==================== PROFILE MANAGEMENT FUNCTIONS ====================

function loadProfileData(currentUser) {
    document.getElementById('editUsername').value = currentUser.username;
    document.getElementById('editEmail').value = currentUser.email || `${currentUser.username}@example.com`;
    document.getElementById('editBio').value = currentUser.bio || '';
    
    // Load avatar if exists
    const userProfiles = JSON.parse(localStorage.getItem('userProfiles')) || {};
    const userProfile = userProfiles[currentUser.username];
    
    const avatarDisplay = document.getElementById('profileAvatarDisplay');
    if (userProfile && userProfile.avatar) {
        avatarDisplay.innerHTML = '';
        const img = document.createElement('img');
        img.src = userProfile.avatar;
        img.alt = 'Profile Avatar';
        avatarDisplay.appendChild(img);
        
        const editBtn = document.createElement('button');
        editBtn.type = 'button';
        editBtn.className = 'profile-avatar-edit';
        editBtn.id = 'editAvatarBtn';
        editBtn.innerHTML = '<i class="fas fa-camera"></i>';
        editBtn.addEventListener('click', () => document.getElementById('avatarInput').click());
        avatarDisplay.appendChild(editBtn);
    } else {
        avatarDisplay.innerHTML = `
            <i class="fas fa-user" aria-hidden="true"></i>
            <button type="button" class="profile-avatar-edit" id="editAvatarBtn" aria-label="Edit profile picture">
                <i class="fas fa-camera" aria-hidden="true"></i>
            </button>
        `;
    }

    document.getElementById('profileNameDisplay').textContent = currentUser.username;
    document.getElementById('profileBioDisplay').textContent = currentUser.bio || 'No bio yet';
}

function handleAvatarUpload(e, currentUser) {
    const file = e.target.files[0];
    if (file) {
        if (file.type.startsWith('image/')) {
            const reader = new FileReader();
            reader.onload = function(e) {
                // Update avatar in modal
                const avatarDisplay = document.getElementById('profileAvatarDisplay');
                avatarDisplay.innerHTML = '';
                const img = document.createElement('img');
                img.src = e.target.result;
                img.alt = 'Profile Avatar';
                avatarDisplay.appendChild(img);
                
                const editBtn = document.createElement('button');
                editBtn.type = 'button';
                editBtn.className = 'profile-avatar-edit';
                editBtn.id = 'editAvatarBtn';
                editBtn.innerHTML = '<i class="fas fa-camera"></i>';
                editBtn.addEventListener('click', () => document.getElementById('avatarInput').click());
                avatarDisplay.appendChild(editBtn);

                // Update avatar in sidebar
                const sidebarAvatar = document.getElementById('sidebarAvatar');
                sidebarAvatar.innerHTML = '';
                const sidebarImg = document.createElement('img');
                sidebarImg.src = e.target.result;
                sidebarImg.alt = 'Profile Avatar';
                sidebarAvatar.appendChild(sidebarImg);
                
                // Update avatar in header
                const headerAvatar = document.getElementById('headerAvatar');
                if (headerAvatar) {
                    headerAvatar.innerHTML = '';
                    const headerImg = document.createElement('img');
                    headerImg.src = e.target.result;
                    headerImg.alt = 'Profile Avatar';
                    headerAvatar.appendChild(headerImg);
                }

                // Save to user profile
                const userProfiles = JSON.parse(localStorage.getItem('userProfiles')) || {};
                if (!userProfiles[currentUser.username]) {
                    userProfiles[currentUser.username] = {};
                }
                userProfiles[currentUser.username].avatar = e.target.result;
                localStorage.setItem('userProfiles', JSON.stringify(userProfiles));

                showToast('Profile picture updated successfully', 'success');
            };
            reader.readAsDataURL(file);
        } else {
            showToast('Please select a valid image file', 'error');
        }
    }
}

function handleEditProfile(currentUser) {
    const newUsername = document.getElementById('editUsername').value;
    const newEmail = document.getElementById('editEmail').value;
    const newBio = document.getElementById('editBio').value;

    // Update user data
    const users = JSON.parse(localStorage.getItem('users')) || [];
    const userIndex = users.findIndex(u => u.id === currentUser.id);
    
    if (userIndex === -1) {
        showToast('User not found', 'error');
        return;
    }

    const oldUsername = users[userIndex].username;
    users[userIndex].username = newUsername;
    users[userIndex].email = newEmail;
    users[userIndex].bio = newBio;

    localStorage.setItem('users', JSON.stringify(users));
    
    // Update current user in localStorage
    const updatedUser = users[userIndex];
    localStorage.setItem('currentUser', JSON.stringify(updatedUser));

    // Update related data if username changed
    if (oldUsername !== newUsername) {
        updateUserDataOnUsernameChange(oldUsername, newUsername);
    }

    // Update UI
    document.getElementById('headerUsername').textContent = newUsername;
    updateSidebarInfo(updatedUser);
    
    document.getElementById('editProfileModal').style.display = 'none';
    showToast('Profile updated successfully!', 'success');
}

function updateUserDataOnUsernameChange(oldUsername, newUsername) {
    // Update userBookmarks
    const userBookmarks = JSON.parse(localStorage.getItem('userBookmarks')) || {};
    if (userBookmarks[oldUsername]) {
        userBookmarks[newUsername] = userBookmarks[oldUsername];
        delete userBookmarks[oldUsername];
        localStorage.setItem('userBookmarks', JSON.stringify(userBookmarks));
    }

    // Update userHistory
    const userHistory = JSON.parse(localStorage.getItem('userHistory')) || {};
    if (userHistory[oldUsername]) {
        userHistory[newUsername] = userHistory[oldUsername];
        delete userHistory[oldUsername];
        localStorage.setItem('userHistory', JSON.stringify(userHistory));
    }

    // Update userArticles
    const userArticles = JSON.parse(localStorage.getItem('userArticles')) || {};
    if (userArticles[oldUsername]) {
        userArticles[newUsername] = userArticles[oldUsername];
        delete userArticles[oldUsername];
        localStorage.setItem('userArticles', JSON.stringify(userArticles));
    }

    // Update userProfiles
    const userProfiles = JSON.parse(localStorage.getItem('userProfiles')) || {};
    if (userProfiles[oldUsername]) {
        userProfiles[newUsername] = userProfiles[oldUsername];
        delete userProfiles[oldUsername];
        localStorage.setItem('userProfiles', JSON.stringify(userProfiles));
    }
}

function deleteAccount(currentUser) {
    if (confirm('Are you sure you want to delete your account? All your data including articles, bookmarks, and history will be permanently lost.')) {
        // Remove user from users list
        const users = JSON.parse(localStorage.getItem('users')) || [];
        const updatedUsers = users.filter(u => u.id !== currentUser.id);
        localStorage.setItem('users', JSON.stringify(updatedUsers));

        // Remove user's articles from main articles list
        const articles = JSON.parse(localStorage.getItem('articles')) || [];
        const userArticles = JSON.parse(localStorage.getItem('userArticles')) || {};
        const myArticles = userArticles[currentUser.username] || [];
        
        const updatedArticles = articles.filter(article => 
            !myArticles.some(myArticle => myArticle.id === article.id)
        );
        localStorage.setItem('articles', JSON.stringify(updatedArticles));

        // Remove user's data from all storage
        const userBookmarks = JSON.parse(localStorage.getItem('userBookmarks')) || {};
        const userHistory = JSON.parse(localStorage.getItem('userHistory')) || {};
        const userProfiles = JSON.parse(localStorage.getItem('userProfiles')) || {};

        delete userBookmarks[currentUser.username];
        delete userHistory[currentUser.username];
        delete userArticles[currentUser.username];
        delete userProfiles[currentUser.username];

        localStorage.setItem('userBookmarks', JSON.stringify(userBookmarks));
        localStorage.setItem('userHistory', JSON.stringify(userHistory));
        localStorage.setItem('userArticles', JSON.stringify(userArticles));
        localStorage.setItem('userProfiles', JSON.stringify(userProfiles));

        localStorage.removeItem('currentUser');
        showToast('Account deleted successfully', 'info');
        
        setTimeout(() => {
            window.location.href = 'index.html';
        }, 1500);
    }
}

function deleteAllMyArticles(currentUser) {
    if (confirm('Are you sure you want to delete all your articles? This action cannot be undone.')) {
        const articles = JSON.parse(localStorage.getItem('articles')) || [];
        const userArticles = JSON.parse(localStorage.getItem('userArticles')) || {};
        const myArticles = getMyArticles(currentUser);
        
        // Remove articles from main list
        const updatedArticles = articles.filter(article => 
            !myArticles.some(myArticle => myArticle.id === article.id)
        );
        
        // Clear user's articles
        userArticles[currentUser.username] = [];
        
        safeSetStorage('articles', updatedArticles);
        safeSetStorage('userArticles', userArticles);
        
        showToast('All your articles have been deleted', 'success');
        renderMagazineArticles();
        updateSidebar();
        updateMagazineStats();
    }
}

// ==================== GLOBAL FUNCTIONS ====================

window.viewArticle = function(articleId) {
    // Add to reading history
    const currentUser = JSON.parse(localStorage.getItem('currentUser'));
    const normalizedArticleId = normalizeId(articleId);
    if (currentUser) {
        const articles = JSON.parse(localStorage.getItem('articles')) || [];
        const article = articles.find(a => normalizeId(a.id) === normalizedArticleId);
        
        if (article) {
            const userHistory = JSON.parse(localStorage.getItem('userHistory')) || {};
            if (!userHistory[currentUser.username]) {
                userHistory[currentUser.username] = [];
            }
            
            // Remove if already exists
            userHistory[currentUser.username] = userHistory[currentUser.username].filter(
                item => normalizeId(item.id) !== normalizedArticleId
            );
            
            // Add to beginning
            userHistory[currentUser.username].unshift({
                id: article.id,
                title: article.title,
                author: article.author,
                viewedAt: new Date().toISOString()
            });
            
            // Keep only last 20 items
            userHistory[currentUser.username] = userHistory[currentUser.username].slice(0, 20);
            
            localStorage.setItem('userHistory', JSON.stringify(userHistory));
        }
    }
    
    window.location.href = `article.html?id=${encodeURIComponent(articleId)}`;
}

window.toggleBookmarkFromList = function(articleId) {
    const currentUser = JSON.parse(localStorage.getItem('currentUser'));
    if (!currentUser) return;
    const normalizedArticleId = normalizeId(articleId);

    const articles = JSON.parse(localStorage.getItem('articles')) || [];
    const article = articles.find(a => normalizeId(a.id) === normalizedArticleId);
    if (!article) return;

    const userBookmarks = JSON.parse(localStorage.getItem('userBookmarks')) || {};
    const currentBookmarks = userBookmarks[currentUser.username] || [];
    const bookmarkIndex = currentBookmarks.findIndex(bm => normalizeId(bm.id) === normalizedArticleId);
    
    if (bookmarkIndex > -1) {
        currentBookmarks.splice(bookmarkIndex, 1);
        showToast('Article removed from bookmarks', 'info');
    } else {
        currentBookmarks.push({
            id: article.id,
            title: article.title,
            author: article.author,
            authorId: article.authorId,
            date: article.date,
            category: article.category,
            image: article.image
        });
        showToast('Article added to bookmarks', 'success');
    }
    
    userBookmarks[currentUser.username] = currentBookmarks;
    safeSetStorage('userBookmarks', userBookmarks);
    renderMagazineArticles();
    
    // Update sidebar if open
    const sidebar = document.getElementById('profileSidebar');
    if (sidebar && sidebar.classList.contains('open')) {
        updateSidebar();
    }
}

window.editArticleFromList = function(articleId) {
    window.location.href = `create-article.html?id=${encodeURIComponent(articleId)}`;
}

window.removeBookmarkFromSidebar = function(articleId) {
    const currentUser = JSON.parse(localStorage.getItem('currentUser'));
    const userBookmarks = JSON.parse(localStorage.getItem('userBookmarks')) || {};
    const currentBookmarks = userBookmarks[currentUser.username] || [];
    const normalizedArticleId = normalizeId(articleId);
    const idx = currentBookmarks.findIndex(bm => normalizeId(bm.id) === normalizedArticleId);
    
    if (idx > -1) {
        currentBookmarks.splice(idx, 1);
        userBookmarks[currentUser.username] = currentBookmarks;
        safeSetStorage('userBookmarks', userBookmarks);
        renderSidebarBookmarks(currentUser);
        renderMagazineArticles();
        showToast('Bookmark removed', 'info');
    }
}

window.editArticleFromSidebar = function(articleId) {
    window.location.href = `create-article.html?id=${encodeURIComponent(articleId)}`;
}

window.deleteMyArticleFromSidebar = function(articleId) {
    if (confirm('Are you sure you want to delete this article? This action cannot be undone.')) {
        const normalizedArticleId = normalizeId(articleId);
        const currentUser = JSON.parse(localStorage.getItem('currentUser'));
        const articles = JSON.parse(localStorage.getItem('articles')) || [];
        const userArticles = JSON.parse(localStorage.getItem('userArticles')) || {};
        
        // Remove from main articles list
        const updatedArticles = articles.filter(a => normalizeId(a.id) !== normalizedArticleId);
        safeSetStorage('articles', updatedArticles);
        
        // Remove from user's articles
        if (userArticles[currentUser.username]) {
            userArticles[currentUser.username] = userArticles[currentUser.username]
                .map(item => (typeof item === 'object' ? item.id : item))
                .filter(id => normalizeId(id) !== normalizedArticleId);
            safeSetStorage('userArticles', userArticles);
        }
        
        renderSidebarMyArticles(currentUser);
        renderMagazineArticles();
        updateMagazineStats();
        showToast('Article deleted successfully', 'success');
    }
}

window.clearSearch = function() {
    document.getElementById('searchInput').value = '';
    document.getElementById('categoryFilter').value = '';
    renderMagazineArticles();
}

function showToast(message, type = 'success', title = null) {
    // Remove existing toasts
    document.querySelectorAll('.toast').forEach(toast => toast.remove());

    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    
    const defaultTitles = {
        success: 'Success',
        error: 'Error',
        info: 'Info',
        warning: 'Warning'
    };
    
    const displayTitle = title || defaultTitles[type] || 'Notification';
    const icon = getToastIcon(type);
    
    toast.innerHTML = `
        <div class="toast-icon-panel">
            <i class="fas fa-${icon}"></i>
        </div>
        <div class="toast-content">
            <div class="toast-header">
                <h3 class="toast-title">${displayTitle}</h3>
            </div>
            <p class="toast-message">${message}</p>
        </div>
        <button class="toast-close" onclick="this.closest('.toast').click()">&times;</button>
    `;
    
    // Close on click
    toast.addEventListener('click', function() {
        toast.classList.remove('show');
        toast.classList.add('hide');
        setTimeout(() => {
            if (toast.parentNode) {
                document.body.removeChild(toast);
            }
        }, 300);
    });
    
    document.body.appendChild(toast);
    
    // Trigger animation
    setTimeout(() => toast.classList.add('show'), 10);
    
    // Auto-dismiss after 3 seconds
    setTimeout(() => {
        if (toast.parentNode) {
            toast.classList.remove('show');
            toast.classList.add('hide');
            setTimeout(() => {
                if (toast.parentNode) {
                    document.body.removeChild(toast);
                }
            }, 300);
        }
    }, 3000);
}

function getToastIcon(type) {
    switch(type) {
        case 'success': return 'check-circle';
        case 'error': return 'exclamation-triangle';
        case 'info': return 'info-circle';
        case 'warning': return 'exclamation-circle';
        default: return 'info-circle';
    }
}

// ==================== DEBUG FUNCTIONS ====================
// Call these from browser console to debug articles issue

window.debugMyArticles = function() {
    const currentUser = JSON.parse(localStorage.getItem('currentUser'));
    const userArticles = JSON.parse(localStorage.getItem('userArticles')) || {};
    const allArticles = JSON.parse(localStorage.getItem('articles')) || [];
    
    console.group('📋 MY ARTICLES DEBUG INFO');
    console.log('Current User:', currentUser);
    console.log('All Articles count:', allArticles.length);
    console.log('UserArticles keys:', Object.keys(userArticles));
    console.log('My Articles count:', (userArticles[currentUser.username] || []).length);
    console.log('My Articles data:', userArticles[currentUser.username] || []);
    
    // Find articles that match user
    const matchingArticles = allArticles.filter(a => 
        a.author === currentUser.username || a.authorId === currentUser.id
    );
    console.log('Articles in main list matching this user:', matchingArticles.length);
    console.log('Matching articles data:', matchingArticles);
    console.groupEnd();
};

window.fixMyArticles = function() {
    const currentUser = JSON.parse(localStorage.getItem('currentUser'));
    if (!currentUser) {
        console.error('User not logged in!');
        return;
    }
    
    console.log('🔧 Attempting to fix "My Articles"...');
    const rebuilt = forceRebuildUserArticles(currentUser);
    
    // Re-render
    console.log('📊 Re-rendering sidebar...');
    const sidebar = document.getElementById('profileSidebar');
    if (sidebar && sidebar.classList.contains('open')) {
        updateSidebar();
        console.log('✅ Sidebar updated! You should see your articles now.');
    } else {
        console.log('💡 Tip: Open the sidebar to see your articles');
    }
};

window.testConsoleLogging = function() {
    console.log('✅ Console logging is working!');
    console.log('Current User:', JSON.parse(localStorage.getItem('currentUser')));
    console.log('Articles:', JSON.parse(localStorage.getItem('articles')));
    console.log('User Articles:', JSON.parse(localStorage.getItem('userArticles')));
};

/**
 * Debug function to verify sidebar menu items and sections are connected
 */
window.debugSidebarStructure = function() {
    console.group('🔍 SIDEBAR STRUCTURE DEBUG');
    
    // Check menu items
    const menuItems = document.querySelectorAll('.sidebar-menu-item');
    console.log('📋 Menu Items Found:', menuItems.length);
    menuItems.forEach(item => {
        const section = item.dataset.section;
        const sectionId = section + 'SidebarSection';
        const sectionEl = document.getElementById(sectionId);
        
        console.log(`  - "${section}"`, {
            menuItem: item,
            generatedId: sectionId,
            sectionElementExists: !!sectionEl,
            isVisible: item.style.display !== 'none'
        });
    });
    
    // Check sections
    const sections = document.querySelectorAll('.sidebar-section');
    console.log('📌 Sections Found:', sections.length);
    sections.forEach(sec => {
        console.log(`  - ${sec.id}`, {
            element: sec,
            isActive: sec.classList.contains('active'),
            hasContent: sec.innerHTML.trim().length > 0
        });
    });
    
    console.groupEnd();
};