Component({
  props: {
    title: '',
    onAction: () => {}
  },
  methods: {
    onTapCard() {
      this.props.onAction();
    }
  }
});
