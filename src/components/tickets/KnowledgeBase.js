import React, { useCallback, useEffect, useState } from 'react';
import { useI18n } from '../../i18n';
import { useAuth } from '../../context/AuthContext';
import Modal from '../floorMaps/Modal';
import { searchKb, getArticle, saveArticle, deleteArticle } from '../../api/ticketApi';
import { CATEGORIES, formatDateTime } from './ticketUtils';

/** Knowledge base: everyone searches and reads published articles; support staff write them. */
function KnowledgeBase({ onError }) {
  const { t, lang } = useI18n();
  const { isAdmin, isProvider } = useAuth();
  const staff = isAdmin || isProvider;
  const [q, setQ] = useState('');
  const [category, setCategory] = useState('');
  const [articles, setArticles] = useState([]);
  const [open, setOpen] = useState(null);
  const [edit, setEdit] = useState(null);

  const load = useCallback(() => searchKb({ q, category }).then(setArticles).catch(onError), [q, category, onError]);
  useEffect(() => {
    const timer = setTimeout(load, 250);
    return () => clearTimeout(timer);
  }, [load]);

  const save = async (e) => {
    e.preventDefault();
    try {
      const saved = await saveArticle(edit);
      setEdit(null);
      await load();
      setOpen(await getArticle(saved.id));
    } catch (err) {
      onError(err);
    }
  };

  return (
    <div className="tk-kb">
      <div className="tk-filters">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('kb.search')} aria-label={t('kb.search')} />
        <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label={t('tk.f.category')}>
          <option value="">{t('tk.f.anyCategory')}</option>
          {CATEGORIES.map((c) => <option key={c} value={c}>{t(`tk.cat.${c}`)}</option>)}
        </select>
        {staff && <button type="button" className="add-btn" onClick={() => setEdit({ title: '', body: '', category: 'other', published: true })}>{t('kb.new')}</button>}
      </div>
      {articles.length === 0 && <p className="tk-empty">{t('kb.none')}</p>}
      <ul className="tk-kb-list">
        {articles.map((a) => (
          <li key={a.id}>
            <button type="button" className="tk-kb-item" onClick={() => getArticle(a.id).then(setOpen).catch(onError)}>
              <strong>{a.title}</strong>
              <span className="tk-row-meta">
                <span>{t(`tk.cat.${a.category}`)}</span>
                {!a.published && <span className="tk-tag is-warn">{t('kb.draft')}</span>}
                <span>{t('kb.views', { n: a.views })}</span>
              </span>
              <span className="tk-excerpt">{a.excerpt}</span>
            </button>
          </li>
        ))}
      </ul>

      {open && (
        <Modal
          title={open.title}
          wide
          onClose={() => setOpen(null)}
          footer={(
            <>
              {staff && <button type="button" className="add-btn" onClick={() => { setEdit({ ...open }); setOpen(null); }}>{t('common.edit')}</button>}
              {staff && (
                <button
                  type="button"
                  className="tk-btn is-danger"
                  onClick={async () => { try { await deleteArticle(open.id); setOpen(null); load(); } catch (err) { onError(err); } }}
                >{t('common.delete')}</button>
              )}
              <button type="button" className="cancel-btn" onClick={() => setOpen(null)}>{t('common.close')}</button>
            </>
          )}
        >
          <p className="tk-sub">{t(`tk.cat.${open.category}`)} · {t('kb.updated', { date: formatDateTime(open.updated_at, lang), name: open.updated_by_name || '' })}</p>
          <div className="tk-article-body">{open.body}</div>
        </Modal>
      )}

      {edit && (
        <Modal
          title={edit.id ? t('kb.edit') : t('kb.new')}
          wide
          onClose={() => setEdit(null)}
          footer={(
            <>
              <button type="submit" form="kb-form" className="add-btn" disabled={!edit.title.trim() || !edit.body.trim()}>{t('common.save')}</button>
              <button type="button" className="cancel-btn" onClick={() => setEdit(null)}>{t('common.cancel')}</button>
            </>
          )}
        >
          <form id="kb-form" className="tk-form" onSubmit={save}>
            <label className="tk-wide">{t('tk.field.title')}<input value={edit.title} onChange={(e) => setEdit({ ...edit, title: e.target.value })} maxLength={200} required /></label>
            <label>{t('tk.field.category')}
              <select value={edit.category} onChange={(e) => setEdit({ ...edit, category: e.target.value })}>
                {CATEGORIES.map((c) => <option key={c} value={c}>{t(`tk.cat.${c}`)}</option>)}
              </select>
            </label>
            <label className="tk-check"><input type="checkbox" checked={edit.published} onChange={(e) => setEdit({ ...edit, published: e.target.checked })} />{t('kb.published')}</label>
            <label className="tk-wide">{t('kb.body')}<textarea rows={12} value={edit.body} onChange={(e) => setEdit({ ...edit, body: e.target.value })} required /></label>
          </form>
        </Modal>
      )}
    </div>
  );
}

export default KnowledgeBase;
