import { useEffect, useId, useRef, useState } from 'react';
import { Button, Input, type InputRef } from 'antd';
import { useLocation, useNavigate } from 'react-router-dom';
import { entityAddress } from '../addresses';

const LABEL = 'Paste an entity ID';
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Opens the entity of an id; the entity's page finds its model. */
export function EntityIdBox() {
  const [text, setText] = useState('');
  const [wrong, setWrong] = useState(false);
  const box = useRef<InputRef>(null);
  const open = useRef<HTMLButtonElement>(null);
  const messageId = useId();
  const navigate = useNavigate();
  const { pathname } = useLocation();

  // On another page the text has done its work. It stays when a page with unsaved changes is not left.
  useEffect(() => {
    setText('');
    setWrong(false);
  }, [pathname]);

  const go = () => {
    const id = text.trim().toLowerCase();
    if (id === '') return;
    if (!UUID.test(id)) {
      setWrong(true);
      box.current?.focus();
      return;
    }
    // The heading of the entity's page takes the focus, but not from a text field. When unsaved changes keep
    // the person here, the focus comes back to the button.
    open.current?.focus();
    navigate(entityAddress(id));
  };

  return (
    <form
      className="entity-id-box"
      onSubmit={(event) => {
        event.preventDefault();
        go();
      }}
    >
      <Input
        ref={box}
        aria-label={LABEL}
        placeholder={LABEL}
        autoComplete="off"
        spellCheck={false}
        value={text}
        status={wrong ? 'error' : undefined}
        aria-invalid={wrong}
        aria-describedby={wrong ? messageId : undefined}
        onChange={(event) => {
          setText(event.target.value);
          setWrong(false);
        }}
        suffix={text === '' ? <span /> : <Button ref={open} type="link" size="small" htmlType="submit">Open</Button>}
      />
      {wrong && <div id={messageId} role="alert" className="entity-id-box__wrong">That is not an entity ID</div>}
    </form>
  );
}
